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
# The dev/staging server's copy (/edura-dev/axiom-token) is made by its own Terraform (infra/aws/dev).
