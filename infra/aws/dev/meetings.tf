# Live Meetings video on the dev/staging server (infra/aws/meetings.tf has production's pair; the
# values come from the same GitHub secrets through the deploy workflow). up.sh hands them to the
# API. Empty = meetings run without video (or TURN).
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

resource "aws_ssm_parameter" "dev_meetings" {
  # Only whether a value is set decides which parameters exist; the values stay secret.
  for_each    = toset([for k, v in local.meeting_params : k if nonsensitive(v != "")])
  name        = "/edura-dev/${each.key}"
  description = "Live Meetings (Cloudflare Realtime) for the dev server, read by up.sh. Made by Terraform from GitHub secrets."
  type        = "SecureString"
  value       = local.meeting_params[each.key]
}
