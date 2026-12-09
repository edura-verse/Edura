# Cloudflare resources. Applied by .github/workflows/cloudflare.yml; state lives in the R2 bucket
# edura-tfstate, which the workflow creates on first run (Terraform cannot create its own state
# bucket, so that one bucket stays outside this file).
#
# Not here yet, because each needs something that does not exist:
#   zone, DNS, TLS, cache rules, WAF, rate-limit rule, edge-header rule -> the product domain
#   uptime-check Worker -> the backend's public address (AWS)
#   Access for staging -> the domain and a staging site
#   app keys for R2 -> the upload/backup code that will use them

terraform {
  required_version = ">= 1.10"
  required_providers {
    cloudflare = { source = "cloudflare/cloudflare", version = "~> 5.28" }
  }
  # R2's S3 API. The endpoint (it contains the account ID) and the keys come from the workflow:
  # -backend-config=backend.hcl and AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.
  backend "s3" {
    bucket                      = "edura-tfstate"
    key                         = "cloudflare/terraform.tfstate"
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

# The provider reads the token from CLOUDFLARE_API_TOKEN.
provider "cloudflare" {}

variable "account_id" { type = string }

locals {
  buckets = {
    "edura-files"   = "uploaded files; private, browsers use short-lived signed URLs"
    "edura-backups" = "encrypted database backups (primary copy)"
    "edura-app"     = "Android app: APKs and latest.json, public read-only at get.<domain> (edge.tf)"
  }
}

# Asia-Pacific: nearest to the users in Pakistan. A bucket's location cannot change later.
resource "cloudflare_r2_bucket" "b" {
  for_each   = local.buckets
  account_id = var.account_id
  name       = each.key
  location   = "apac"
}

# Interrupted multipart uploads otherwise keep their parts, and their storage bill, forever.
# Database backups (written nightly by .github/workflows/backup.yml under db/) are deleted after
# 30 days, so the bucket stays inside R2's free 10 GB.
resource "cloudflare_r2_bucket_lifecycle" "b" {
  for_each    = cloudflare_r2_bucket.b
  account_id  = var.account_id
  bucket_name = each.value.name
  rules = concat(
    [{
      id         = "abort-incomplete-uploads"
      enabled    = true
      conditions = { prefix = "" }
      abort_multipart_uploads_transition = {
        condition = { type = "Age", max_age = 86400 }
      }
    }],
    each.key != "edura-backups" ? [] : [{
      id         = "expire-backups-after-30-days"
      enabled    = true
      conditions = { prefix = "db/" }
      delete_objects_transition = {
        condition = { type = "Age", max_age = 2592000 }
      }
    }],
  )
}

output "buckets" { value = keys(cloudflare_r2_bucket.b) }
