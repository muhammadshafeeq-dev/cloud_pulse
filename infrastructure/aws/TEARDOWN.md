# CloudPulse AWS Teardown & Cost Notes

> **Status:** NOT VERIFIED ON AWS

## Cost Notes (Important for Student Accounts)
- **Stop or terminate resources immediately after demos.** An Application Load Balancer (~$0.0225/hr + LCU), Elastic IP (charged when unattached or in use on some plans), and 3 EC2 instances (`t3.small`/`t3.micro`) accrue hourly charges if left running.
- **NAT Gateway vs Temporary Public IP on EC2-3:** A NAT Gateway costs ~$0.045/hr (~$32/month) plus data processing. For a student demo, attaching a **temporary public IP** to EC2-3 during initial Docker image pull and removing it afterwards avoids NAT Gateway charges completely.

## Teardown Order (Prevent Dependency Errors)
Delete resources in reverse dependency order:

1. **Application Load Balancer & Listeners**
   ```bash
   aws elbv2 delete-load-balancer --load-balancer-arn "$ALB_ARN"
   ```
2. **Target Groups** (wait ~30s after deleting the ALB)
   ```bash
   aws elbv2 delete-target-group --target-group-arn "$TG_FRONTEND_ARN"
   aws elbv2 delete-target-group --target-group-arn "$TG_BACKEND_ARN"
   ```
3. **EC2 Instances** (`EC2-1`, `EC2-2`, `EC2-3`)
   ```bash
   aws ec2 terminate-instances --instance-ids "$EC2_WEB_ID" "$EC2_APP_ID" "$EC2_DATA_ID"
   aws ec2 wait instance-terminated --instance-ids "$EC2_WEB_ID" "$EC2_APP_ID" "$EC2_DATA_ID"
   ```
4. **Elastic IP (EC2-1)**
   ```bash
   aws ec2 release-address --allocation-id "$EIP_ALLOC_ID"
   ```
5. **Security Groups** (`Data SG`, `App SG`, `Web SG`, `ALB SG` — delete in reverse reference order)
6. **IAM Instance Profile & Role** (`cloudpulse-ec2-profile`, `cloudpulse-ec2-role`)
7. **EBS Volumes / Snapshots** (verify no unattached volumes remain under EC2 → Volumes).
