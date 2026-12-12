#!/usr/bin/env bash
# Runs edura-up (up.sh) on a server through SSM and prints its output. Usage: rollout.sh <Name tag>
# Exit 0: rolled out. 3: the server is off (it starts on the recorded release at its next
# power-on). Anything else: the rollout failed; up.sh leaves the old release serving.
# Shared by the release job (aws.yml) for the release and for its rollback.
set -euo pipefail
name=${1:?usage: rollout.sh <server Name tag>}
read -r id state < <(aws ec2 describe-instances \
  --filters Name=tag:Name,Values="$name" Name=instance-state-name,Values=pending,running,stopping,stopped \
  --query 'Reservations[0].Instances[0].[InstanceId,State.Name]' --output text)
echo "server $id is $state"
if [ "$state" != running ] && [ "$state" != pending ]; then exit 3; fi
aws ec2 wait instance-running --instance-ids "$id"
for _ in $(seq 60); do
  [ "$(aws ssm describe-instance-information --filters Key=InstanceIds,Values="$id" \
    --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ] && break
  sleep 10
done
cmd=$(aws ssm send-command --instance-ids "$id" --document-name AWS-RunShellScript \
  --comment "deploy ${GITHUB_SHA::7}" --timeout-seconds 1200 \
  --parameters 'commands=["/usr/local/bin/edura-up"]' --query Command.CommandId --output text)
while :; do
  st=$(aws ssm get-command-invocation --command-id "$cmd" --instance-id "$id" --query Status --output text 2>/dev/null || echo Pending)
  case "$st" in Pending | InProgress | Delayed) sleep 10 ;; *) break ;; esac
done
aws ssm get-command-invocation --command-id "$cmd" --instance-id "$id" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text
[ "$st" = Success ] || { echo "deploy on the server failed: $st"; exit 1; }
