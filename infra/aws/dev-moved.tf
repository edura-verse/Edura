# The dev/staging server moved to its own Terraform (infra/aws/dev, state aws/dev.tfstate) on
# 2026-12-12. Production's Terraform forgets these resources WITHOUT deleting them; the plan shows
# them as "forget". Delete this file together with infra/aws/dev/adopt.tf once both have applied.
removed {
  from = aws_instance.dev
  lifecycle { destroy = false }
}

removed {
  from = aws_iam_role.dev
  lifecycle { destroy = false }
}

removed {
  from = aws_iam_role_policy_attachment.dev_ssm
  lifecycle { destroy = false }
}

removed {
  from = aws_iam_role_policy.dev
  lifecycle { destroy = false }
}

removed {
  from = aws_iam_instance_profile.dev
  lifecycle { destroy = false }
}

removed {
  from = aws_s3_object.dev_file
  lifecycle { destroy = false }
}

removed {
  from = aws_s3_object.dev_env
  lifecycle { destroy = false }
}

removed {
  from = aws_ssm_parameter.dev_supabase_url
  lifecycle { destroy = false }
}

removed {
  from = aws_ssm_parameter.dev_axiom_token
  lifecycle { destroy = false }
}
