# The dev/staging server's own domain (repository variable DEV_DOMAIN). Empty = nothing here is
# created. Separate from `domain` (edge.tf), which is production's: never point DOMAIN at a test
# domain, it would send it to the production server.
#
# Creates: the zone (empty: no import of the registrar's old records), TLS 1.2 minimum,
# always-HTTPS, the remotely managed tunnel `edura-dev` and its two DNS records (the domain and
# *.domain for organization addresses). The Cloudflare workflow then stores the tunnel's token as
# /edura-dev/tunnel-token and https://<dev_domain> as /edura-dev/site-url; dev's next start uses them.
# By hand, once: at the registrar, set the name servers the workflow prints.

variable "dev_domain" {
  type        = string
  default     = ""
  description = "Dev/staging domain, e.g. example.shop. Empty = nothing in dev.tf is created."
}

locals {
  dev = var.dev_domain == "" ? 0 : 1
}

resource "cloudflare_zone" "dev" {
  count   = local.dev
  account = { id = var.account_id }
  name    = var.dev_domain
  type    = "full"
}

resource "cloudflare_zone_setting" "dev" {
  for_each   = local.dev == 0 ? {} : { min_tls_version = "1.2", always_use_https = "on" }
  zone_id    = cloudflare_zone.dev[0].id
  setting_id = each.key
  value      = each.value
}

resource "cloudflare_zero_trust_tunnel_cloudflared" "dev" {
  count      = local.dev
  account_id = var.account_id
  name       = "edura-dev"
  config_src = "cloudflare"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "dev" {
  count      = local.dev
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.dev[0].id
  config = {
    ingress = [
      { hostname = var.dev_domain, service = "http://api:8080" },
      { hostname = "*.${var.dev_domain}", service = "http://api:8080" },
      { service = "http_status:404" },
    ]
  }
}

resource "cloudflare_dns_record" "dev" {
  for_each = local.dev == 0 ? toset([]) : toset([var.dev_domain, "*.${var.dev_domain}"])
  zone_id  = cloudflare_zone.dev[0].id
  name     = each.key
  type     = "CNAME"
  content  = "${cloudflare_zero_trust_tunnel_cloudflared.dev[0].id}.cfargotunnel.com"
  proxied  = true
  ttl      = 1
}

output "dev_tunnel_id" { value = one(cloudflare_zero_trust_tunnel_cloudflared.dev[*].id) }
output "dev_name_servers" { value = one(cloudflare_zone.dev[*].name_servers) }
