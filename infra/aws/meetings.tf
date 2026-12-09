# Live Meetings video (Cloudflare Realtime SFU, optional TURN). The values come from GitHub
# secrets (CF_REALTIME_APP_ID, CF_REALTIME_APP_SECRET, CF_TURN_KEY_ID, CF_TURN_KEY_SECRET) through
# the deploy workflow; up.sh hands them to the API. Empty = meetings run without video (or TURN).
variable "cf_realtime_app_id" {
  type      = string
  default   = ""
  sensitive = true
}
variable "cf_realtime_app_secret" {
  type      = string
  default   = ""
  sensitive = true
}
variable "cf_turn_key_id" {
  type      = string
  default   = ""
  sensitive = true
}
variable "cf_turn_key_secret" {
  type      = string
  default   = ""
  sensitive = true
}

locals {
  meeting_params = {
    "cf-realtime-app-id"     = var.cf_realtime_app_id
    "cf-realtime-app-secret" = var.cf_realtime_app_secret
    "cf-turn-key-id"         = var.cf_turn_key_id
    "cf-turn-key-secret"     = var.cf_turn_key_secret
  }
}

resource "aws_ssm_parameter" "meetings" {
  # Only whether a value is set decides which parameters exist; the values stay secret.
  for_each    = toset([for k, v in local.meeting_params : k if nonsensitive(v != "")])
  name        = "/edura/${each.key}"
  description = "Live Meetings (Cloudflare Realtime), read by up.sh. Made by Terraform from GitHub secrets."
  type        = "SecureString"
  value       = local.meeting_params[each.key]
}
