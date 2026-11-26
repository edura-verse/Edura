# Alerts that reach the owner by email, all inside AWS's free tiers: one SNS topic, two CloudWatch
# alarms (10 are free) and IAM Access Analyzer. ALERT_EMAIL empty = no topic and no alarms.
#
# The host is off most of the day and a stopped host sends no data, so "no data" means fine here.
# The first time AWS emails a subscription confirmation: click the link, or nothing is delivered.
# Whether the site itself answers is checked by .github/workflows/watch.yml (09:45 Pakistan time).

resource "aws_sns_topic" "alerts" {
  count = var.alert_email == "" ? 0 : 1
  name  = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "owner" {
  count     = var.alert_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts[0].arn
  protocol  = "email"
  endpoint  = var.alert_email
}

locals {
  alarm_actions = var.alert_email == "" ? [] : [aws_sns_topic.alerts[0].arn]
}

# A fresh boot reports "failed" for a few minutes while the checks initialise, so 3 x 5 minutes.
resource "aws_cloudwatch_metric_alarm" "host_status" {
  alarm_name          = "${local.name}-host-status-check"
  alarm_description   = "The host is running but failed an EC2 status check for 15 minutes."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed"
  dimensions          = { InstanceId = aws_instance.host.id }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
}

# CPU credits are on "standard", which throttles instead of billing extra: a low balance = slow site.
resource "aws_cloudwatch_metric_alarm" "host_cpu_credits" {
  alarm_name          = "${local.name}-host-cpu-credits-low"
  alarm_description   = "The host's CPU credit balance is nearly gone, so it is being throttled."
  namespace           = "AWS/EC2"
  metric_name         = "CPUCreditBalance"
  dimensions          = { InstanceId = aws_instance.host.id }
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 3
  threshold           = 10
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
}

# Free. Reports anything in this account (a bucket, a role) that outsiders can reach.
# Off while the account is on the AWS Free plan: its service control policy refuses
# access-analyzer:TagResource, so creating the analyzer fails and stops the whole deploy
# (AWS run 45790683881, 2026-11-26). Set access_analyzer = true after moving to a paid plan.
variable "access_analyzer" {
  type    = bool
  default = false
}

resource "aws_accessanalyzer_analyzer" "account" {
  count         = var.access_analyzer ? 1 : 0
  analyzer_name = local.name
  type          = "ACCOUNT"
}
