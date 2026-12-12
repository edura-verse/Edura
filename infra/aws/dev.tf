# Dev/staging: a second, separate server for developing and testing (1-5 people). Design:
# infra-architecture.md section 15.
#
# Same build as production (same images, compose.yml and up.sh, same no-inbound network), so what
# passes here behaves the same there. Kept apart from production where it matters:
#   - its own database: Neon (/edura-dev/supabase-url), never prod data
#   - its own secrets folder /edura-dev/*; its role cannot read production's /edura/*
#   - its own host files in s3://<host bucket>/dev/ and its own quick-tunnel address
# Cost: it never starts on a schedule (Power workflow, by hand), switches itself off
# dev_auto_off_minutes after every start, and the nightly backstop (power.tf) stops it too.
# No data volume, no snapshots, no alarms: nothing on it is worth keeping.

variable "dev_auto_off_minutes" {
  type        = number
  default     = 180
  description = "The dev/staging server powers itself off this long after every start (180 = 3 h)."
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

resource "aws_s3_object" "dev_file" {
  for_each = fileset("${path.module}/host", "**") # gateway/ included
  bucket   = aws_s3_bucket.host.id
  key      = "dev/${each.value}"
  source   = "${path.module}/host/${each.value}"
  etag     = filemd5("${path.module}/host/${each.value}")
}

resource "aws_s3_object" "dev_env" {
  bucket  = aws_s3_bucket.host.id
  key     = "dev/host.env"
  content = <<-EOT
    REGION=${var.region}
    REGISTRY=${split("/", aws_ecr_repository.app["api"].repository_url)[0]}
    DATA_VOLUME=
    AUTO_OFF_MINUTES=${var.dev_auto_off_minutes}
    PARAMS=/edura-dev
  EOT
}

resource "aws_iam_role" "dev" {
  name               = "${local.name}-dev"
  assume_role_policy = aws_iam_role.host.assume_role_policy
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
        Resource = [for r in aws_ecr_repository.app : r.arn]
      },
      {
        Effect    = "Allow"
        Action    = "s3:ListBucket"
        Resource  = aws_s3_bucket.host.arn
        Condition = { StringLike = { "s3:prefix" = ["dev/", "dev/*"] } }
      },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.host.arn}/dev/*" },
      {
        # /edura-dev/* only: a compromised dev server cannot read production's secrets.
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:PutParameter"]
        Resource = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.me.account_id}:parameter/edura-dev/*"
      },
    ]
  })
}

resource "aws_iam_instance_profile" "dev" {
  name = "${local.name}-dev"
  role = aws_iam_role.dev.name
}

resource "aws_instance" "dev" {
  ami                                  = data.aws_ssm_parameter.al2023_arm.insecure_value
  instance_type                        = "t4g.small" # same as production: staging must behave like it
  subnet_id                            = aws_subnet.s["public-a"].id
  vpc_security_group_ids               = [aws_security_group.host.id] # no inbound rules
  associate_public_ip_address          = true                         # outbound only; no charge while stopped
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

  user_data = templatefile("${path.module}/cloud-init.sh", {
    bucket = aws_s3_bucket.host.bucket
    prefix = "dev"
    region = var.region
  })

  lifecycle {
    ignore_changes = [ami, user_data, associate_public_ip_address]
  }

  tags = { Name = "${local.name}-dev", Env = "dev" }

  depends_on = [aws_s3_object.dev_file, aws_s3_object.dev_env]
}

resource "aws_ssm_parameter" "dev_supabase_url" {
  count       = nonsensitive(var.dev_supabase_url != "") ? 1 : 0
  name        = "/edura-dev/supabase-url"
  description = "Dev/staging database admin connection string (Neon direct), read by up.sh"
  type        = "SecureString"
  value       = var.dev_supabase_url
}

output "dev_instance_id" { value = aws_instance.dev.id }
