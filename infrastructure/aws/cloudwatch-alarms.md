# CloudPulse CloudWatch Alarms & Optional CloudWatch Agent

> **Status:** NOT VERIFIED ON AWS

## Suggested CloudWatch Alarms
1. **ALB Unhealthy Target (`UnHealthyHostCount >= 1`)**
   - Namespace: `AWS/ApplicationELB`, Metric: `UnHealthyHostCount`, Period: `60s`, Evaluation Periods: `2`.
   - Fires when `backend-a` or `backend-b` fails `/api/health` (for example during the failure demo).
2. **High ALB 5xx Rate (`HTTPCode_Target_5XX_Count > 5`)**
   - Namespace: `AWS/ApplicationELB`, Statistic: `Sum`, Period: `60s`.
3. **EC2 High CPU (`CPUUtilization > 80%`)**
   - Namespace: `AWS/EC2`, Instance: `EC2-2` (App tier), Period: `300s` (or `60s` with detailed monitoring).

## Optional: CloudWatch Agent (Memory & Disk Metrics)
EC2 hypervisor metrics (`AWS/EC2`) do not include OS memory or disk usage. To collect `mem_used_percent` and `disk_used_percent` under the `CWAgent` namespace:

1. Attach the AWS managed policy `CloudWatchAgentServerPolicy` to `cloudpulse-ec2-role`.
2. Install and configure the agent on Amazon Linux 2023:
   ```bash
   sudo dnf install -y amazon-cloudwatch-agent
   sudo tee /opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json > /dev/null <<'EOF'
   {
     "metrics": {
       "namespace": "CWAgent",
       "metrics_collected": {
         "mem": { "measurement": ["mem_used_percent"] },
         "disk": { "measurement": ["used_percent"], "resources": ["/"] }
       }
     }
   }
   EOF
   sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
     -a fetch-config -m ec2 -s -c file:/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json
   ```
