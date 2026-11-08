# Account-wide safety nets (all free).

# Every new EBS volume and snapshot in this region is encrypted, whoever creates it.
resource "aws_ebs_encryption_by_default" "on" {
  enabled = true
}

# Account-wide S3 public access block: not managed here. On this Free plan account the setting is
# accepted but never becomes readable (AWS-managed organization), so Terraform cannot track it.
# Every bucket we create sets its own block (host.tf), and new buckets block public access by default.
removed {
  from = aws_s3_account_public_access_block.all
  lifecycle { destroy = false }
}

# Measures usage BEFORE credits, so it shows how fast the $100 credit is being spent.
resource "aws_budgets_budget" "monthly" {
  count        = var.alert_email == "" ? 0 : 1
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  dynamic "notification" {
    for_each = [
      { pct = 50, type = "ACTUAL" },
      { pct = 90, type = "ACTUAL" },
      { pct = 100, type = "FORECASTED" },
    ]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value.pct
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value.type
      subscriber_email_addresses = [var.alert_email]
    }
  }
}
