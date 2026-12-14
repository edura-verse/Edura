# Rahbar's language model: Amazon Bedrock, called by the API with a Bedrock API key (a bearer token).
#
# Terraform makes the key and puts it straight into Parameter Store, where up.sh reads it at every
# start (AI_PROVIDER=bedrock). Nobody types, copies or sees it; it never passes through GitHub. Like
# the database string, its value also sits in the Terraform state in R2.
#
# Off by default. Set the repository variable BEDROCK_AI to "true" and run the AWS workflow to
# switch it on; set it back to anything else and run with "allow destroy" to remove the key, the
# user and the parameter (the next start of the server then runs without AI).

variable "bedrock_ai" {
  type        = bool
  default     = false
  description = "Create the Bedrock API key for Rahbar (repository variable BEDROCK_AI)."
}

variable "bedrock_models" {
  type    = list(string)
  default = ["amazon.nova-micro-v1:0", "amazon.nova-lite-v1:0"]
  # The only models the key may call. They must be served inside var.region: the Free plan has no
  # cross-Region inference, so Claude Haiku (au./global. profiles only in Sydney) cannot be listed
  # until the account is on a paid plan, and a profile then needs its own inference-profile ARN.
  description = "Bedrock foundation model ids the API key may invoke. AI_MODEL must be one of them."
}

variable "bedrock_key_days" {
  type        = number
  default     = 365
  description = "The key stops working this many days after it is made. Rotate before then."
}

variable "bedrock_key_serial" {
  type        = number
  default     = 1
  description = "Raise by one and run the AWS workflow with \"allow destroy\" to replace the key."
}

locals {
  bedrock = var.bedrock_ai ? 1 : 0
}

# A user that can do one thing: ask the listed models a question. No console, no access keys.
resource "aws_iam_user" "bedrock" {
  count = local.bedrock
  name  = "${local.name}-bedrock"
}

resource "aws_iam_user_policy" "bedrock" {
  count = local.bedrock
  name  = "invoke-listed-models"
  user  = aws_iam_user.bedrock[0].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      # Needed to present a Bedrock API key at all; it grants nothing by itself.
      { Effect = "Allow", Action = "bedrock:CallWithBearerToken", Resource = "*" },
      {
        Effect   = "Allow"
        Action   = "bedrock:InvokeModel" # what the Converse API checks
        Resource = [for m in var.bedrock_models : "arn:aws:bedrock:${var.region}::foundation-model/${m}"]
      },
    ]
  })
}

resource "terraform_data" "bedrock_key_serial" {
  count            = local.bedrock
  triggers_replace = var.bedrock_key_serial
}

# The Bedrock API key itself ("long-term key": an IAM service-specific credential).
resource "aws_iam_service_specific_credential" "bedrock" {
  count               = local.bedrock
  service_name        = "bedrock.amazonaws.com"
  user_name           = aws_iam_user.bedrock[0].name
  credential_age_days = var.bedrock_key_days

  lifecycle {
    replace_triggered_by = [terraform_data.bedrock_key_serial[0]]
  }
}

resource "aws_ssm_parameter" "bedrock_api_key" {
  count       = local.bedrock
  name        = "/edura/bedrock-api-key"
  description = "Bedrock API key for Rahbar, read by up.sh. Made by Terraform; do not edit by hand."
  type        = "SecureString"
  value       = aws_iam_service_specific_credential.bedrock[0].service_credential_secret
}

output "bedrock_key_expires" {
  value       = one(aws_iam_service_specific_credential.bedrock[*].expiration_date)
  description = "When the Bedrock API key stops working (empty while Bedrock is off)."
}

# ---------------------------------------------------------------- Gemini (the AI provider in use)
# Edura's AI is Google Gemini on the free tier (backend/src/platform/ai/chain.ts). The key is made by
# hand in Google AI Studio (https://aistudio.google.com/apikey), stored as the GitHub secret
# GEMINI_API_KEY, and this puts it in Parameter Store, where up.sh reads it at every start. Empty =
# no parameter = AI off. The Bedrock resources above stay off (repository variable BEDROCK_AI unset).
variable "gemini_api_key" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Google AI Studio API key (GitHub secret GEMINI_API_KEY). Empty = the server runs with AI off."
}

resource "aws_ssm_parameter" "gemini_api_key" {
  count       = nonsensitive(var.gemini_api_key != "") ? 1 : 0
  name        = "/edura/gemini-api-key"
  description = "Gemini API key for Rahbar and the AI tools, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.gemini_api_key
}
