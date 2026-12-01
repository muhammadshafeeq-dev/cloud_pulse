# CloudPulse AWS Security Group Rules

> **Status:** NOT VERIFIED ON AWS (created from specification; verify after deploying with `DEPLOY.md`).

All security groups use **least-privilege source-SG references** instead of wide CIDR blocks wherever possible. No SSH port (`22`) is opened on any instance — connect using **AWS Systems Manager (SSM) Session Manager**.

| Security Group | Instance / Resource | Inbound Allowed (Source → Port/Protocol) | Outbound Allowed | Notes |
| --- | --- | --- | --- | --- |
| **ALB SG** (`cloudpulse-alb-sg`) | Application Load Balancer | `YOUR_IP/32` → `80/TCP` (and `443/TCP` if ACM HTTPS is enabled), plus `EC2-1_EIP/32` → `80/TCP` (or `443/TCP`) so Locust traffic reaches the ALB when IP-restricted | `Web SG` on `80/TCP`; `App SG` on `8001/TCP` and `8002/TCP` | Open `80`/`443` to `0.0.0.0/0` only during supervisor demo if needed. |
| **Web SG** (`cloudpulse-web-sg`) | EC2-1 (`web-tools`: static Nginx + Locust) | `ALB SG` → `80/TCP`; `App SG` → `8089/TCP` (Locust controller API) | `0.0.0.0/0` (or ALB + SSM endpoints) | Has an Elastic IP so Locust outbound traffic to the ALB can be allowlisted in `ALB SG`. No SSH port. |
| **App SG** (`cloudpulse-app-sg`) | EC2-2 (`app`: `backend-a` :8001 + `backend-b` :8002) | `ALB SG` → `8001/TCP`, `8002/TCP` | `Data SG` on `5432/TCP` & `6379/TCP`; `Web SG` on `8089/TCP`; `443/TCP` (AWS CloudWatch/ELBv2 APIs & SSM) | No direct public access to backend ports. |
| **Data SG** (`cloudpulse-data-sg`) | EC2-3 (`data`: PostgreSQL + Redis) | `App SG` → `5432/TCP`, `6379/TCP` | `443/TCP` during initial Docker image pull / SSM only | **No public IP** and **no internet-facing inbound rules**. |
