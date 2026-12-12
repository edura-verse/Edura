# Container logs to Axiom. The API token comes from the GitHub secret AXIOM_TOKEN through the
# deploy workflow; up.sh hands it to the "logs" container (host/vector.yaml). Empty = no shipping.
variable "axiom_token" {
  type      = string
  default   = ""
  sensitive = true
}

resource "aws_ssm_parameter" "axiom_token" {
  count       = nonsensitive(var.axiom_token != "") ? 1 : 0
  name        = "/edura/axiom-token"
  description = "Axiom API token for container logs, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.axiom_token
}

# The dev/staging server (dev.tf) cannot read /edura/*, so it gets its own copy of the same token.
# Its up.sh sends to the Axiom dataset "development" instead of "edura".
resource "aws_ssm_parameter" "dev_axiom_token" {
  count       = nonsensitive(var.axiom_token != "") ? 1 : 0
  name        = "/edura-dev/axiom-token"
  description = "Axiom API token for the dev server's container logs, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.axiom_token
}
