# The host, its images, its files and its backups.

# ---------------------------------------------------------------- images
resource "aws_ecr_repository" "app" {
  for_each             = toset(["api", "web"])
  name                 = "${local.name}-${each.key}"
  image_tag_mutability = "IMMUTABLE" # a tag (the git commit) always means the same image
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "AES256" }
}

resource "aws_ecr_lifecycle_policy" "app" {
  for_each   = aws_ecr_repository.app
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      # Shared by production and dev/staging (infra/aws/dev). Dev deploys more often, so keep enough that
      # production's running release is never expired under it (its next boot would fail to pull).
      description = "keep the 10 newest images (production + dev releases and rollbacks)"
      selection   = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 10 }
      action      = { type = "expire" }
    }]
  })
}

# ---------------------------------------------------------------- host files
# compose.yml and up.sh live here; the host syncs them on every boot and every deploy, so changing
# them never needs a new server.
resource "aws_s3_bucket" "host" {
  bucket = "${local.name}-host-${data.aws_caller_identity.me.account_id}"
}

resource "aws_s3_bucket_public_access_block" "host" {
  bucket                  = aws_s3_bucket.host.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "host" {
  bucket = aws_s3_bucket.host.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_object" "host_file" {
  for_each = fileset("${path.module}/host", "**") # gateway/ included
  bucket   = aws_s3_bucket.host.id
  key      = "host/${each.value}"
  source   = "${path.module}/host/${each.value}"
  etag     = filemd5("${path.module}/host/${each.value}")
}

# Facts the host scripts need (nothing secret).
resource "aws_s3_object" "host_env" {
  bucket  = aws_s3_bucket.host.id
  key     = "host/host.env"
  content = <<-EOT
    REGION=${var.region}
    REGISTRY=${split("/", aws_ecr_repository.app["api"].repository_url)[0]}
    DATA_VOLUME=${aws_ebs_volume.data.id}
    AUTO_OFF_MINUTES=${var.auto_off_minutes}
    PARAMS=/edura
  EOT
}

# ---------------------------------------------------------------- host identity
resource "aws_iam_role" "host" {
  name = "${local.name}-host"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "host_ssm" {
  role       = aws_iam_role.host.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore" # Session Manager + Run Command
}

resource "aws_iam_role_policy" "host" {
  name = "edura-host"
  role = aws_iam_role.host.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
        Resource = [for r in aws_ecr_repository.app : r.arn]
      },
      { Effect = "Allow", Action = "s3:ListBucket", Resource = aws_s3_bucket.host.arn },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.host.arn}/host/*" },
      {
        # Secrets are generated ON the host at first start and kept here (SecureString, free tier).
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:PutParameter"]
        Resource = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.me.account_id}:parameter/edura/*"
      },
    ]
  })
}

resource "aws_iam_instance_profile" "host" {
  name = "${local.name}-host"
  role = aws_iam_role.host.name
}

# ---------------------------------------------------------------- the host
data "aws_ssm_parameter" "al2023_arm" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_instance" "host" {
  ami                                  = data.aws_ssm_parameter.al2023_arm.insecure_value
  instance_type                        = var.instance_type
  subnet_id                            = aws_subnet.s["public-a"].id
  vpc_security_group_ids               = [aws_security_group.host.id]
  associate_public_ip_address          = true # outbound only (no NAT gateway); released while stopped, so no charge then
  iam_instance_profile                 = aws_iam_instance_profile.host.name
  instance_initiated_shutdown_behavior = "stop" # the auto-off timer's poweroff stops (never deletes) the server
  disable_api_termination              = true
  monitoring                           = false # detailed monitoring is paid

  credit_specification {
    cpu_credits = "standard" # "unlimited" can bill for sustained bursts; standard throttles instead
  }

  metadata_options {
    http_tokens                 = "required" # IMDSv2 only
    http_put_response_hop_limit = 1          # containers cannot reach the instance's AWS credentials
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 10
    encrypted   = true
  }

  user_data = templatefile("${path.module}/cloud-init.sh", {
    bucket = aws_s3_bucket.host.bucket
    prefix = "host"
    region = var.region
  })

  lifecycle {
    # ami, user_data: a newer AMI or boot script never replaces a running server.
    # associate_public_ip_address: AWS reports false while the server is stopped (the address is
    # released), which Terraform would treat as a change that forces replacing the server.
    ignore_changes = [ami, user_data, associate_public_ip_address]
  }

  tags = { Name = "${local.name}-host" }

  depends_on = [aws_s3_object.host_file, aws_s3_object.host_env]
}

# PostgreSQL data lives on its own volume: it survives replacing the server, and is what gets
# snapshotted.
resource "aws_ebs_volume" "data" {
  availability_zone = local.azs[0]
  size              = 10
  type              = "gp3"
  encrypted         = true
  tags              = { Name = "${local.name}-data", Backup = "daily" }
  lifecycle { prevent_destroy = true }
}

resource "aws_volume_attachment" "data" {
  device_name                    = "/dev/sdf"
  volume_id                      = aws_ebs_volume.data.id
  instance_id                    = aws_instance.host.id
  stop_instance_before_detaching = true
}

# ---------------------------------------------------------------- backups
# Daily snapshot of the data volume, last 7 kept (incremental: pennies a month).
resource "aws_iam_role" "dlm" {
  name = "${local.name}-dlm"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "dlm.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "dlm" {
  role       = aws_iam_role.dlm.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "data" {
  description        = "edura data volume daily keep 7"
  execution_role_arn = aws_iam_role.dlm.arn
  state              = "ENABLED"
  policy_details {
    resource_types = ["VOLUME"]
    target_tags    = { Backup = "daily" }
    schedule {
      name      = "daily"
      copy_tags = true
      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["21:00"] # UTC = 02:00 in Pakistan, when the server is normally off
      }
      retain_rule { count = 7 }
    }
  }
}

# The database connection string the host reads at every boot (up.sh). Kept as a SecureString; the
# value comes from the GitHub secret SUPABASE_URL and also sits in the Terraform state in R2.
resource "aws_ssm_parameter" "supabase_url" {
  count       = var.supabase_url == "" ? 0 : 1
  name        = "/edura/supabase-url"
  description = "Supabase session pooler connection string (admin), read by up.sh"
  type        = "SecureString"
  value       = var.supabase_url
}
