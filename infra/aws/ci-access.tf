# CI access for everything except Terraform itself. The build, release, power and check workflows
# sign in as this user instead of the admin one (edura-github-deploy, created by hand and used only
# by the Terraform job), so a leaked or abused build job cannot touch IAM, networking or data.
#
# It can: push the two images, move production's release pointer, run the deploy command on the production host,
# start/stop it, read the public address and the power schedule, and read key ages. Its rights on the dev/staging
# server are a separate policy made by dev's own Terraform (infra/aws/dev).
# Its access key is created by hand (a key made by Terraform would sit in the state file):
# IAM -> Users -> edura-github-app -> Security credentials -> Create access key -> repository
# secrets AWS_APP_ACCESS_KEY_ID / AWS_APP_SECRET_ACCESS_KEY. Rotate every 90 days (keys.yml warns).

resource "aws_iam_user" "app" {
  name = "${local.name}-github-app"
}

locals {
  account_id    = data.aws_caller_identity.me.account_id
  admin_ci_user = "${local.name}-github-deploy" # the Terraform job's user; not managed here
}

resource "aws_iam_user_policy" "app" {
  name = "deploy-and-power"
  user = aws_iam_user.app.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      {
        Effect = "Allow"
        Action = [
          "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
          "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:DescribeImages",
        ]
        Resource = [for r in aws_ecr_repository.app : r.arn]
      },
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:PutParameter"]
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/edura/image-tag"
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/edura/public-url"
      },
      {
        Effect = "Allow"
        Action = "ssm:SendCommand"
        Resource = [
          "arn:aws:ssm:${var.region}::document/AWS-RunShellScript",
          aws_instance.host.arn,
        ]
      },
      # These two do not support resource-level permissions.
      { Effect = "Allow", Action = ["ssm:DescribeInstanceInformation", "ssm:GetCommandInvocation", "ec2:DescribeInstances"], Resource = "*" },
      { Effect = "Allow", Action = ["ec2:StartInstances", "ec2:StopInstances"], Resource = aws_instance.host.arn },
      {
        Effect   = "Allow"
        Action   = "scheduler:GetSchedule"
        Resource = "arn:aws:scheduler:${var.region}:${local.account_id}:schedule/default/${local.name}-power-on"
      },
      {
        Effect   = "Allow"
        Action   = "iam:ListAccessKeys"
        Resource = ["arn:aws:iam::${local.account_id}:user/${local.admin_ci_user}", aws_iam_user.app.arn]
      },
    ]
  })
}
