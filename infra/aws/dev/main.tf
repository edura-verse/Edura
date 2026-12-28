# Dev/staging: a second, separate server for developing and testing (1-5 people). Design:
# infra-architecture.md section 15.
#
# Its own Terraform, with its own state (aws/dev.tfstate), applied by the AWS workflow's dev runs.
# Production's Terraform (infra/aws) is applied only by prod runs. Neither touches the other's
# resources, so a change to dev never needs a production release, and the other way round.
# Dev only READS what it shares with production, looked up by name: the network and its no-inbound
# security group, the image repositories, the host-files bucket and the CI user.
#
# Same build as production (same images, compose.yml and up.sh, same no-inbound network), so what
# passes here behaves the same there. Kept apart from production where it matters:
#   - its own database: Neon (/edura-dev/supabase-url), never prod data
#   - its own secrets folder /edura-dev/*; its role cannot read production's /edura/*
#   - its own host files in s3://<host bucket>/dev/ and its own address
# Cost: it never starts on a schedule (Power workflow, by hand), switches itself off
# dev_auto_off_minutes after every start, and a nightly backstop (below) stops it too.
# No data volume, no snapshots, no alarms: nothing on it is worth keeping.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
  # Same R2 bucket as production, another key. The workflow writes backend.hcl (endpoint + keys).
  backend "s3" {
    bucket                      = "edura-tfstate"
    key                         = "aws/dev.tfstate"
    region                      = "auto"
    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}

variable "region" {
  type    = string
  default = "ap-southeast-2"
}

variable "dev_auto_off_minutes" {
  type        = number
  default     = 180
  description = "The dev/staging server powers itself off this long after every start (180 = 3 h)."
}

variable "dev_power_off_cron" {
  type        = string
  default     = "cron(59 23 * * ? *)" # 23:59 daily, Pakistan time: backstop if it ever fails to switch itself off
  description = "Nightly stop of the dev/staging server."
}

variable "dev_supabase_url" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Dev/staging database admin string: Neon direct connection (GitHub secret SUPABASE_URL_DEV). Empty = Terraform leaves /edura-dev/supabase-url alone."
  validation {
    condition     = var.dev_supabase_url == "" || can(regex("^postgres(ql)?://[A-Za-z0-9_.-]+:[^@/]+@[a-z0-9.-]+(:[0-9]+)?/[a-z0-9_]+(\\?[^@/]*)?$", var.dev_supabase_url))
    error_message = "dev_supabase_url must be a postgres:// admin connection string (Neon direct, or a Supabase session pooler)."
  }
}

variable "dev_gemini_api_key" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Google AI Studio key for the dev server (GitHub secret GEMINI_API_KEY_DEV): a separate Google project, so dev cannot use up production's free quota. Empty = dev runs with AI off."
}

variable "dev_resend_api_key" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Resend API key for the dev server (GitHub secret RESEND_API_KEY_DEV, else EDURA_RESEND_API). Empty = no email step on dev."
}

variable "dev_mail_from" {
  type        = string
  default     = ""
  description = "Sender for dev email, on a domain verified in Resend (repository variable MAIL_FROM_DEV)."
}

variable "axiom_token" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Axiom ingest token (GitHub secret AXIOM_TOKEN). Empty = the dev server ships no logs."
}

locals {
  name       = "edura-dev"
  account_id = data.aws_caller_identity.me.account_id
  # Production's IAM role for the host has this same trust policy (host.tf).
  ec2_trust = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "edura", Env = "test", ManagedBy = "terraform" }
  }
}

# ---------------------------------------------------------------- shared with production (read only)
data "aws_caller_identity" "me" {}

data "aws_s3_bucket" "host" {
  bucket = "edura-host-${local.account_id}"
}

data "aws_ecr_repository" "app" {
  for_each = toset(["api", "web"])
  name     = "edura-${each.key}"
}

data "aws_subnet" "public_a" {
  tags = { Name = "edura-public-a" }
}

data "aws_security_group" "host" {
  name   = "edura-host" # no inbound rules
  vpc_id = data.aws_subnet.public_a.vpc_id
}

data "aws_ssm_parameter" "al2023_arm" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

# ---------------------------------------------------------------- host files
resource "aws_s3_object" "dev_file" {
  for_each = fileset("${path.module}/../host", "**") # gateway/ included
  bucket   = data.aws_s3_bucket.host.id
  key      = "dev/${each.value}"
  source   = "${path.module}/../host/${each.value}"
  etag     = filemd5("${path.module}/../host/${each.value}")
}

resource "aws_s3_object" "dev_env" {
  bucket  = data.aws_s3_bucket.host.id
  key     = "dev/host.env"
  content = <<-EOT
    REGION=${var.region}
    REGISTRY=${split("/", data.aws_ecr_repository.app["api"].repository_url)[0]}
    DATA_VOLUME=
    AUTO_OFF_MINUTES=${var.dev_auto_off_minutes}
    PARAMS=/edura-dev
  EOT
}

# ---------------------------------------------------------------- the server
resource "aws_iam_role" "dev" {
  name               = local.name
  assume_role_policy = local.ec2_trust
}

resource "aws_iam_role_policy_attachment" "dev_ssm" {
  role       = aws_iam_role.dev.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "dev" {
  name = "edura-dev"
  role = aws_iam_role.dev.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
        Resource = [for r in data.aws_ecr_repository.app : r.arn]
      },
      {
        Effect    = "Allow"
        Action    = "s3:ListBucket"
        Resource  = data.aws_s3_bucket.host.arn
        Condition = { StringLike = { "s3:prefix" = ["dev/", "dev/*"] } }
      },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${data.aws_s3_bucket.host.arn}/dev/*" },
      {
        # /edura-dev/* only: a compromised dev server cannot read production's secrets.
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:PutParameter"]
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/edura-dev/*"
      },
    ]
  })
}

resource "aws_iam_instance_profile" "dev" {
  name = local.name
  role = aws_iam_role.dev.name
}

resource "aws_instance" "dev" {
  ami                                  = data.aws_ssm_parameter.al2023_arm.insecure_value
  instance_type                        = "t4g.small" # same as production: staging must behave like it
  subnet_id                            = data.aws_subnet.public_a.id
  vpc_security_group_ids               = [data.aws_security_group.host.id] # no inbound rules
  associate_public_ip_address          = true                              # outbound only; no charge while stopped
  iam_instance_profile                 = aws_iam_instance_profile.dev.name
  instance_initiated_shutdown_behavior = "stop"
  monitoring                           = false

  credit_specification {
    cpu_credits = "standard" # never bills for bursts
  }

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 10
    encrypted   = true
  }

  user_data = templatefile("${path.module}/../cloud-init.sh", {
    bucket = data.aws_s3_bucket.host.bucket
    prefix = "dev"
    region = var.region
  })

  lifecycle {
    ignore_changes = [ami, user_data, associate_public_ip_address]
  }

  tags = { Name = local.name, Env = "dev" }

  depends_on = [aws_s3_object.dev_file, aws_s3_object.dev_env]
}

# ---------------------------------------------------------------- settings the server reads
resource "aws_ssm_parameter" "dev_supabase_url" {
  count       = nonsensitive(var.dev_supabase_url != "") ? 1 : 0
  name        = "/edura-dev/supabase-url"
  description = "Dev/staging database admin connection string (Neon direct), read by up.sh"
  type        = "SecureString"
  value       = var.dev_supabase_url
}

resource "aws_ssm_parameter" "dev_gemini_api_key" {
  count       = nonsensitive(var.dev_gemini_api_key != "") ? 1 : 0
  name        = "/edura-dev/gemini-api-key"
  description = "Gemini API key for the dev server, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.dev_gemini_api_key
}

# Email codes (infra/aws/email.tf has production's pair).
resource "aws_ssm_parameter" "dev_resend_api_key" {
  count       = nonsensitive(var.dev_resend_api_key != "") ? 1 : 0
  name        = "/edura-dev/resend-api-key"
  description = "Resend API key for the dev server, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.dev_resend_api_key
}

resource "aws_ssm_parameter" "dev_mail_from" {
  count       = var.dev_mail_from != "" ? 1 : 0
  name        = "/edura-dev/mail-from"
  description = "Sender address for dev email, read by up.sh."
  type        = "String"
  value       = var.dev_mail_from
}

# up.sh sends this server's logs to the Axiom dataset "development" (production: "edura").
resource "aws_ssm_parameter" "dev_axiom_token" {
  count       = nonsensitive(var.axiom_token != "") ? 1 : 0
  name        = "/edura-dev/axiom-token"
  description = "Axiom API token for the dev server's container logs, read by up.sh. Made by Terraform from a GitHub secret."
  type        = "SecureString"
  value       = var.axiom_token
}

# ---------------------------------------------------------------- nightly stop (backstop)
resource "aws_iam_role" "power" {
  name = "${local.name}-power"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "power" {
  name = "stop-dev"
  role = aws_iam_role.power.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "ec2:StopInstances", Resource = aws_instance.dev.arn }]
  })
}

resource "aws_scheduler_schedule" "power_off" {
  name                         = "${local.name}-power-off"
  schedule_expression          = var.dev_power_off_cron
  schedule_expression_timezone = "Asia/Karachi"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = "arn:aws:scheduler:::aws-sdk:ec2:stopInstances"
    role_arn = aws_iam_role.power.arn
    input    = jsonencode({ InstanceIds = [aws_instance.dev.id] })
    retry_policy { maximum_retry_attempts = 3 }
  }
}

# ---------------------------------------------------------------- CI access to this server
# The release and Power workflows sign in as production's CI user edura-github-app (ci-access.tf).
# What they may do on dev is granted here, as a separate policy on that user.
resource "aws_iam_policy" "ci" {
  name        = "${local.name}-ci"
  description = "Lets the edura-github-app CI user release to, and start/stop, the dev/staging server."
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:PutParameter"]
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/edura-dev/image-tag"
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/edura-dev/public-url"
      },
      {
        Effect   = "Allow"
        Action   = "ssm:SendCommand"
        Resource = ["arn:aws:ssm:${var.region}::document/AWS-RunShellScript", aws_instance.dev.arn]
      },
      # Dev releases bring their own host files (compose.yml, up.sh ...), so a branch is tried on
      # dev exactly as it would run.
      { Effect = "Allow", Action = "s3:PutObject", Resource = "${data.aws_s3_bucket.host.arn}/dev/*" },
      { Effect = "Allow", Action = ["ec2:StartInstances", "ec2:StopInstances"], Resource = aws_instance.dev.arn },
    ]
  })
}

resource "aws_iam_user_policy_attachment" "ci" {
  user       = "edura-github-app"
  policy_arn = aws_iam_policy.ci.arn
}

output "dev_instance_id" { value = aws_instance.dev.id }
