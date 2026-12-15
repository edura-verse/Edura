# ---------------------------------------------------------------- Resend (email codes)
# Students and parents confirm an email at first sign-in with a code sent through Resend
# (backend/src/platform/email). The key is made in the Resend dashboard and stored as the GitHub
# secret RESEND_API_KEY; the sender (repository variable MAIL_FROM, e.g. "Edura <no-reply@...>")
# must be on a domain verified in Resend. Empty key = no parameter = the API does not ask anyone to
# confirm an email (contactEmailGateOn), so nobody is locked out before email works.
variable "resend_api_key" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Resend API key (GitHub secret RESEND_API_KEY). Empty = no email step."
}

variable "mail_from" {
  type        = string
  default     = ""
  description = "Sender for Edura email, on a domain verified in Resend (repository variable MAIL_FROM)."
}

resource "aws_ssm_parameter" "resend_api_key" {
  count       = nonsensitive(var.resend_api_key != "") ? 1 : 0
  name        = "/edura/resend-api-key"
  description = "Resend API key, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.resend_api_key
}

resource "aws_ssm_parameter" "mail_from" {
  count       = var.mail_from != "" ? 1 : 0
  name        = "/edura/mail-from"
  description = "Sender address for Edura email, read by up.sh."
  type        = "String"
  value       = var.mail_from
}
