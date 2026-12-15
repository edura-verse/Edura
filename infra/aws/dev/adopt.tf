# One-time move (2026-12-12): until then production's Terraform (infra/aws) owned the dev server.
# These imports take the existing resources into this state without touching them; production's
# Terraform forgets them in infra/aws/dev-moved.tf. Delete this file and that one after the first
# AWS dev run has applied (its plan says "N to import").
data "aws_instances" "dev" {
  instance_tags = { Name = "edura-dev" }
  filter {
    name   = "instance-state-name"
    values = ["pending", "running", "stopping", "stopped"]
  }
}

import {
  for_each = toset(data.aws_instances.dev.ids)
  to       = aws_instance.dev
  id       = each.value
}

import {
  to = aws_iam_role.dev
  id = "edura-dev"
}

import {
  to = aws_iam_role_policy_attachment.dev_ssm
  id = "edura-dev/arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

import {
  to = aws_iam_role_policy.dev
  id = "edura-dev:edura-dev"
}

import {
  to = aws_iam_instance_profile.dev
  id = "edura-dev"
}

# Settings production's Terraform made: imported only if they exist (and are still wanted here).
data "aws_ssm_parameters_by_path" "dev" {
  path = "/edura-dev"
}

import {
  for_each = nonsensitive(var.dev_supabase_url != "") ? toset([for n in data.aws_ssm_parameters_by_path.dev.names : n if n == "/edura-dev/supabase-url"]) : toset([])
  to       = aws_ssm_parameter.dev_supabase_url[0]
  id       = each.value
}

import {
  for_each = nonsensitive(var.axiom_token != "") ? toset([for n in data.aws_ssm_parameters_by_path.dev.names : n if n == "/edura-dev/axiom-token"]) : toset([])
  to       = aws_ssm_parameter.dev_axiom_token[0]
  id       = each.value
}
