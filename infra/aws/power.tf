# "Winter soldier": the server only runs when someone needs it.
#   - auto-off: the host powers itself off auto_off_minutes (3.5 h) after EVERY start, however it
#     was started (this schedule, the EC2 console, or the Power workflow). Implemented on the host
#     (infra/aws/host/up.sh, a systemd timer), so it costs nothing.
#   - power-on: EventBridge Scheduler starts it on a cron (Pakistan time).
#   - power-off: a nightly stop as a backstop in case the host ever hangs.
# EventBridge Scheduler calls EC2 directly (no Lambda); 14 M invocations a month are free.

resource "aws_iam_role" "power" {
  name = "${local.name}-power"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.me.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "power" {
  name = "start-stop-host"
  role = aws_iam_role.power.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["ec2:StartInstances", "ec2:StopInstances"], Resource = [aws_instance.host.arn, aws_instance.dev.arn] }]
  })
}

resource "aws_scheduler_schedule" "power" {
  for_each = {
    # Only production starts on a schedule; dev/staging is started by hand (Power workflow).
    on  = { action = "startInstances", cron = var.power_on_cron, enabled = var.power_on_enabled, ids = [aws_instance.host.id] }
    off = { action = "stopInstances", cron = var.power_off_cron, enabled = true, ids = [aws_instance.host.id, aws_instance.dev.id] }
  }
  name                         = "${local.name}-power-${each.key}"
  schedule_expression          = each.value.cron
  schedule_expression_timezone = var.timezone
  state                        = each.value.enabled ? "ENABLED" : "DISABLED"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = "arn:aws:scheduler:::aws-sdk:ec2:${each.value.action}"
    role_arn = aws_iam_role.power.arn
    input    = jsonencode({ InstanceIds = each.value.ids })
    retry_policy { maximum_retry_attempts = 3 }
  }
}
