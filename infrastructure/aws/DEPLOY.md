# CloudPulse AWS Deployment Guide (3-EC2 + ALB)

> **Verification Notice:** Every AWS command and script in this folder is **NOT VERIFIED ON AWS** until you execute it on your own AWS account and record the results.

---

## 1. Architecture Summary

| Host | Role | Containers | Public IP |
| --- | --- | --- | --- |
| **EC2-1 (`web-tools`)** | Presentation + Load Generator | `frontend` (`NGINX_VARIANT=static`, `:80`), `locust` (`:8089`) | Yes (Elastic IP) |
| **EC2-2 (`app`)** | Application Tier | `backend-a` (`:8001`), `backend-b` (`:8002`), `db-init` | Yes (outbound AWS/pulls) |
| **EC2-3 (`data`)** | Data Tier | `postgres` (`:5432`, EBS-backed), `redis` (`:6379`) | **No** (SSM only) |

**Honest Limitation & Option B:**
- Running `backend-a` (:8001) and `backend-b` (:8002) on **EC2-2** provides two genuinely independent processes with separate memory and separate ALB target-group health checks. However, it does **not** give host-level fault tolerance (if EC2-2 fails, both targets fail).
- **Option B (Host-Level Isolation Alternative):** Place `frontend` + `backend-a` on EC2-1 and `backend-b` + `locust` on EC2-2, registering EC2-1:8001 and EC2-2:8002 in `tg-backend`. This trades strict tier separation for host-level fault tolerance.

---

## 2. Stage 1 — VPC, Subnets & Security Groups

**Console:**
1. Use your default VPC or create one VPC (`10.0.0.0/16`) with **two public subnets in two different Availability Zones** (ALB requires at least two AZs).
2. Create the four Security Groups (`cloudpulse-alb-sg`, `cloudpulse-web-sg`, `cloudpulse-app-sg`, `cloudpulse-data-sg`) matching [security-groups.md](./security-groups.md).

**AWS CLI Equivalent:**
```bash
# Inspect default VPC and two subnets in different AZs
VPC_ID=$(aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query "Vpcs[0].VpcId" --output text)
SUBNET_A=$(aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC_ID --query "Subnets[0].SubnetId" --output text)
SUBNET_B=$(aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC_ID --query "Subnets[1].SubnetId" --output text)

# Create Security Groups
ALB_SG=$(aws ec2 create-security-group --group-name cloudpulse-alb-sg --description "CloudPulse ALB" --vpc-id "$VPC_ID" --query GroupId --output text)
WEB_SG=$(aws ec2 create-security-group --group-name cloudpulse-web-sg --description "CloudPulse EC2-1" --vpc-id "$VPC_ID" --query GroupId --output text)
APP_SG=$(aws ec2 create-security-group --group-name cloudpulse-app-sg --description "CloudPulse EC2-2" --vpc-id "$VPC_ID" --query GroupId --output text)
DATA_SG=$(aws ec2 create-security-group --group-name cloudpulse-data-sg --description "CloudPulse EC2-3" --vpc-id "$VPC_ID" --query GroupId --output text)

# Add SG rules (replace YOUR_IP/32)
aws ec2 authorize-security-group-ingress --group-id "$ALB_SG" --protocol tcp --port 80 --cidr YOUR_IP/32
aws ec2 authorize-security-group-ingress --group-id "$WEB_SG" --protocol tcp --port 80 --source-group "$ALB_SG"
aws ec2 authorize-security-group-ingress --group-id "$WEB_SG" --protocol tcp --port 8089 --source-group "$APP_SG"
aws ec2 authorize-security-group-ingress --group-id "$APP_SG" --protocol tcp --port 8001 --source-group "$ALB_SG"
aws ec2 authorize-security-group-ingress --group-id "$APP_SG" --protocol tcp --port 8002 --source-group "$ALB_SG"
aws ec2 authorize-security-group-ingress --group-id "$DATA_SG" --protocol tcp --port 5432 --source-group "$APP_SG"
aws ec2 authorize-security-group-ingress --group-id "$DATA_SG" --protocol tcp --port 6379 --source-group "$APP_SG"
```

---

## 3. Stage 2 — IAM Instance Role (No Access Keys)

Attach `AmazonSSMManagedInstanceCore` (for SSH-free SSM Session Manager) and [iam/iam-policy.json](./iam/iam-policy.json) (for CloudWatch + `DescribeTargetHealth`):

```bash
aws iam create-role --role-name cloudpulse-ec2-role \
  --assume-role-policy-document file://infrastructure/aws/iam/trust-policy.json
aws iam attach-role-policy --role-name cloudpulse-ec2-role \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam put-role-policy --role-name cloudpulse-ec2-role \
  --policy-name CloudPulseMonitoring \
  --policy-document file://infrastructure/aws/iam/iam-policy.json
aws iam create-instance-profile --instance-profile-name cloudpulse-ec2-profile
aws iam add-role-to-instance-profile --instance-profile-name cloudpulse-ec2-profile --role-name cloudpulse-ec2-role
```

---

## 4. Stage 3 — Launch the Three EC2 Instances

**Critical AWS Traps to Avoid:**
1. **IMDSv2 Hop Limit (`HttpPutResponseHopLimit=2`):** Containers sit behind a Docker bridge hop. Set `--metadata-options HttpTokens=required,HttpPutResponseHopLimit=2` on **EC2-2**, otherwise `CACHED_EC2_ID` and `boto3` IAM credentials will fail inside Docker!
2. **Encrypted EBS Volumes:** Enable EBS encryption (`Encrypted=true`) on all instances.
3. **EC2-3 Outbound Access Trade-Off:** EC2-3 has **no public IP**. To pull Docker images on EC2-3 without paying for a NAT Gateway (~$32/mo), either attach a temporary public IP during setup and disassociate it afterwards, or use VPC Interface Endpoints (`ecr.api`, `ecr.dkr`, `s3`, `ssm`).

```bash
AMI_ID=$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 --query "Parameter.Value" --output text)

# EC2-1 (web-tools) + Elastic IP
EC2_WEB_ID=$(aws ec2 run-instances --image-id "$AMI_ID" --instance-type t3.micro \
  --subnet-id "$SUBNET_A" --security-group-ids "$WEB_SG" \
  --iam-instance-profile Name=cloudpulse-ec2-profile \
  --metadata-options HttpTokens=required,HttpPutResponseHopLimit=2 \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":16,"Encrypted":true}}]' \
  --user-data file://infrastructure/aws/user-data/ec2-web.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=cloudpulse-web-tools}]' \
  --query "Instances[0].InstanceId" --output text)

EIP_ALLOC_ID=$(aws ec2 allocate-address --domain vpc --query AllocationId --output text)
EC2_1_EIP=$(aws ec2 describe-addresses --allocation-ids "$EIP_ALLOC_ID" --query "Addresses[0].PublicIp" --output text)
aws ec2 wait instance-running --instance-ids "$EC2_WEB_ID"
aws ec2 associate-address --instance-id "$EC2_WEB_ID" --allocation-id "$EIP_ALLOC_ID"
aws ec2 authorize-security-group-ingress --group-id "$ALB_SG" --protocol tcp --port 80 --cidr "${EC2_1_EIP}/32"

# EC2-2 (app) — MUST have HttpPutResponseHopLimit=2
EC2_APP_ID=$(aws ec2 run-instances --image-id "$AMI_ID" --instance-type t3.small \
  --subnet-id "$SUBNET_A" --security-group-ids "$APP_SG" \
  --iam-instance-profile Name=cloudpulse-ec2-profile \
  --metadata-options HttpTokens=required,HttpPutResponseHopLimit=2 \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":16,"Encrypted":true}}]' \
  --user-data file://infrastructure/aws/user-data/ec2-app.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=cloudpulse-app}]' \
  --query "Instances[0].InstanceId" --output text)

# EC2-3 (data) — No public IP
EC2_DATA_ID=$(aws ec2 run-instances --image-id "$AMI_ID" --instance-type t3.small \
  --subnet-id "$SUBNET_B" --security-group-ids "$DATA_SG" \
  --no-associate-public-ip-address \
  --iam-instance-profile Name=cloudpulse-ec2-profile \
  --metadata-options HttpTokens=required,HttpPutResponseHopLimit=2 \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":20,"Encrypted":true}}]' \
  --user-data file://infrastructure/aws/user-data/ec2-data.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=cloudpulse-data}]' \
  --query "Instances[0].InstanceId" --output text)
```

---

## 5. Stage 4 — ALB, Target Groups & Listener Rules

1. **Create Target Groups:**
   - `tg-frontend`: HTTP port `80`, health check `/`, matcher `200`, register `EC2-1` on port `80`.
   - `tg-backend`: HTTP port `8001`, health check `/api/health`, matcher `200`, interval `10s`, timeout `5s`, healthy threshold `2`, unhealthy threshold `2`. Register **`EC2-2` twice**: once on port **`8001`** and once on port **`8002`**.
2. **Create Internet-Facing ALB** across `SUBNET_A` and `SUBNET_B` with `ALB_SG`.
3. **Raise ALB Idle Timeout to `120s`** (EC2 → Load Balancers → Attributes) so the dashboard WebSocket stays open cleanly alongside the 15s client ping.
4. **Listener Rules (Port 80, or Port 443 with ACM):**
   - Priority 10: Path `/api/*` → forward to `tg-backend`
   - Priority 20: Path `/ws/*` → forward to `tg-backend`
   - Default: forward to `tg-frontend`
5. **HTTPS (ACM) vs HTTP-Only Trade-Off:** If you own a domain, request an ACM certificate, add an HTTPS:443 listener, and redirect HTTP:80 → HTTPS:443. Without a domain, HTTP-only is used for the demo; **restrict `ALB_SG` to your IP + `EC2-1_EIP/32`** and document that tokens travel in cleartext over HTTP.

---

## 6. Stage 5 — Deploy Containers via SSM & Verify

Connect to each host via `aws ssm start-session --target <INSTANCE_ID>`, clone the repo into `/opt/cloudpulse/repo`, copy `.env.example` → `.env`, and run `docker compose up -d --build` in order: **EC2-3 (`ec2-data`) → EC2-2 (`ec2-app`) → EC2-1 (`ec2-web`)**.

Then run [verify.sh](./verify.sh):
```bash
./infrastructure/aws/verify.sh "http://$ALB_DNS" "$TG_BACKEND_ARN" "$CLOUDPULSE_ACCESS_TOKEN"
```
