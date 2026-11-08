# Edura on AWS (Free plan, ap-southeast-2 Sydney) + Cloudflare. Design: infra-architecture.md.
# Applied by .github/workflows/aws.yml; state lives in the Cloudflare R2 bucket edura-tfstate.
#
# One small ARM host runs web + API + PostgreSQL in Docker. It has NO inbound ports: visitors arrive
# through a Cloudflare Tunnel the host dials out, the owner gets a shell through SSM Session Manager.
# Cost savers: no NAT gateway, no load balancer, no RDS, no Elastic IP, standard (not unlimited) CPU
# credits, the host switches itself off 3.5 h after every start, and a schedule starts/stops it.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
  # R2's S3 API. The workflow writes backend.hcl with the endpoint and the R2 keys (derived from
  # the Cloudflare token), so they never mix with the AWS keys in AWS_ACCESS_KEY_ID.
  backend "s3" {
    bucket                      = "edura-tfstate"
    key                         = "aws/terraform.tfstate"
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
  default = "ap-southeast-2" # Sydney: the ONLY region the Free plan allows this account (probed 2026-11-08); Mumbai after upgrading
}

variable "instance_type" {
  type    = string
  default = "t4g.small" # 2 vCPU (burstable ARM), 2 GiB: web + API + PostgreSQL with headroom
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Budget alerts go here (GitHub secret ALERT_EMAIL). Empty = no budget."
}

variable "supabase_url" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Supabase session pooler connection string for the admin role (GitHub secret SUPABASE_URL). Empty = Terraform leaves /edura/supabase-url alone."
  validation {
    condition     = var.supabase_url == "" || can(regex("^postgres(ql)?://postgres\\.[a-z0-9]+:[^@/]+@[a-z0-9.-]+\\.pooler\\.supabase\\.com:5432/[a-z0-9_]+$", var.supabase_url))
    error_message = "supabase_url must be the Supabase session pooler string: postgresql://postgres.<ref>:<password>@<region>.pooler.supabase.com:5432/postgres (the direct db.<ref>.supabase.co host is IPv6-only)."
  }
}

variable "monthly_budget_usd" {
  type    = number
  default = 10
}

# "Winter soldier": when the host runs. Times are Pakistan time.
variable "auto_off_minutes" {
  type        = number
  default     = 210
  description = "The host powers itself off this long after every start (210 = 3.5 h). 0 = never."
}

variable "power_on_enabled" {
  type    = bool
  default = true
}

variable "power_on_cron" {
  type    = string
  default = "cron(0 9 ? * MON-SAT *)" # 09:00 Monday to Saturday
}

variable "power_off_cron" {
  type    = string
  default = "cron(59 23 * * ? *)" # 23:59 daily: backstop if the host ever fails to switch itself off
}

variable "timezone" {
  type    = string
  default = "Asia/Karachi"
}

locals {
  name = "edura"
  azs  = ["${var.region}a", "${var.region}b"]
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "edura", Env = "test", ManagedBy = "terraform" }
  }
}

data "aws_caller_identity" "me" {}

output "instance_id" { value = aws_instance.host.id }
output "registry" { value = split("/", aws_ecr_repository.app["api"].repository_url)[0] }
output "host_bucket" { value = aws_s3_bucket.host.bucket }
