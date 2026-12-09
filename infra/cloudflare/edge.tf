# The public edge for the product domain. NOTHING here is created until `domain` is set, so this
# file is safe to ship before the domain exists. Setting it (a repository variable or a -var) and
# running the Cloudflare workflow creates, in order:
#   zone + DNSSEC + TLS 1.2 minimum + always-HTTPS   the domain's front door
#   named tunnel + DNS record                         replaces the random trycloudflare.com address
#   one rate-limit rule on sign-in / sign-up          the Free plan allows exactly one rule
#   Turnstile widget                                  the key pair for the sign-up/sign-in forms
#   Access in front of the owner portal               only for owner_emails, when portal_path is set
#
# After the first apply, by hand (see infra-architecture.md, Domain day):
#   1. at the registrar, point the domain's name servers at the ones Cloudflare shows for the zone
#   2. copy the tunnel's token (Zero Trust -> Networks -> Tunnels -> edura) into Parameter Store as
#      /edura/tunnel-token and the https address as /edura/site-url; up.sh then switches to it
# Not codified: the Free Managed Ruleset (Cloudflare turns it on for Free zones; confirm under
# Security -> WAF -> Managed rules) and wiring Turnstile into the forms (an application change).
#
# Never applied against a live account yet: `terraform validate` only. Read the first plan.

variable "domain" {
  type        = string
  default     = ""
  description = "The product domain, e.g. example.com. Empty = nothing in edge.tf is created."
}

variable "owner_emails" {
  type        = list(string)
  default     = []
  description = "Who may open the owner portal (Cloudflare Access sends them a one-time code)."
}

variable "portal_path" {
  type        = string
  default     = ""
  sensitive   = true
  description = "The server's PORTAL_PATH (hidden first path segment). Empty = no Access rule."
}

locals {
  edge   = var.domain == "" ? 0 : 1
  portal = var.domain == "" || var.portal_path == "" || length(var.owner_emails) == 0 ? 0 : 1
}

resource "cloudflare_zone" "site" {
  count   = local.edge
  account = { id = var.account_id }
  name    = var.domain
  type    = "full"
}

resource "cloudflare_zone_dnssec" "site" {
  count   = local.edge
  zone_id = cloudflare_zone.site[0].id
  status  = "active"
}

resource "cloudflare_zone_setting" "site" {
  for_each   = local.edge == 0 ? {} : { min_tls_version = "1.2", always_use_https = "on" }
  zone_id    = cloudflare_zone.site[0].id
  setting_id = each.key
  value      = each.value
}

# Remotely managed: the host only runs `cloudflared tunnel run` with the token; the route lives here.
resource "cloudflare_zero_trust_tunnel_cloudflared" "site" {
  count      = local.edge
  account_id = var.account_id
  name       = "edura"
  config_src = "cloudflare"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "site" {
  count      = local.edge
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.site[0].id
  config = {
    ingress = [
      { hostname = var.domain, service = "http://api:8080" }, # web listens on api's network namespace
      # Every school's own address, <school-code>.<domain>: the web app reads the code from the host.
      { hostname = "*.${var.domain}", service = "http://api:8080" },
      { service = "http_status:404" },
    ]
  }
}

resource "cloudflare_dns_record" "site" {
  count   = local.edge
  zone_id = cloudflare_zone.site[0].id
  name    = var.domain
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.site[0].id}.cfargotunnel.com"
  proxied = true
  ttl     = 1
}

# Every school's own address. Cloudflare's free Universal SSL certificate covers *.<domain> (one level).
resource "cloudflare_dns_record" "schools" {
  count   = local.edge
  zone_id = cloudflare_zone.site[0].id
  name    = "*.${var.domain}"
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.site[0].id}.cfargotunnel.com"
  proxied = true
  ttl     = 1
}

# The Free plan has one rate-limit rule, counted per visitor address over 10 seconds, with a 10 second
# block. The application keeps its own, stricter per-account limits; this only stops floods early.
resource "cloudflare_ruleset" "rate_limit" {
  count   = local.edge
  zone_id = cloudflare_zone.site[0].id
  name    = "edura sign-in and sign-up flood guard"
  kind    = "zone"
  phase   = "http_ratelimit"
  rules = [{
    description = "More than 20 sign-in/sign-up requests in 10 seconds from one address"
    enabled     = true
    action      = "block"
    expression  = "starts_with(http.request.uri.path, \"/api/auth/\") or http.request.uri.path eq \"/api/signup\""
    ratelimit = {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 10
      requests_per_period = 20
      mitigation_timeout  = 10
    }
  }]
}

# Bot check for the public forms. Free. The site key is public; the secret stays on the server.
resource "cloudflare_turnstile_widget" "site" {
  count      = local.edge
  account_id = var.account_id
  name       = "edura"
  domains    = [var.domain]
  mode       = "managed"
}

resource "cloudflare_zero_trust_access_policy" "owner" {
  count            = local.portal
  account_id       = var.account_id
  name             = "edura owner portal"
  decision         = "allow"
  session_duration = "8h"
  include          = [for e in var.owner_emails : { email = { email = e } }]
}

# A second lock in front of the owner portal (payment approvals): Cloudflare checks a one-time
# code sent to owner_emails before the request reaches the application's own sign-in.
resource "cloudflare_zero_trust_access_application" "portal" {
  count            = local.portal
  account_id       = var.account_id
  name             = "edura owner portal"
  type             = "self_hosted"
  session_duration = "8h"
  destinations     = [{ type = "public", uri = "${var.domain}/${var.portal_path}" }]
  policies         = [{ id = cloudflare_zero_trust_access_policy.owner[0].id, precedence = 1 }]
}

output "tunnel_id" { value = one(cloudflare_zero_trust_tunnel_cloudflared.site[*].id) }
output "turnstile_site_key" { value = one(cloudflare_turnstile_widget.site[*].sitekey) }
output "turnstile_secret" {
  value     = one(cloudflare_turnstile_widget.site[*].secret)
  sensitive = true
}
output "name_servers" { value = one(cloudflare_zone.site[*].name_servers) }
