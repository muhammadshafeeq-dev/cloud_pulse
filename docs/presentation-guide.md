# CloudPulse — Supervisor Presentation & Viva Guide

## 1. Plain-Language Project Explanation

**CloudPulse** is a live cloud infrastructure laboratory. Instead of just talking about load balancing, caching, and database bottlenecks in theory, it runs a real multi-container web application and generates real concurrent user traffic against it so you can **watch** what happens in real time:
1. A load balancer splits incoming requests across two separate backend servers (`backend-a` and `backend-b`).
2. A seeded PostgreSQL database (50,000+ rows) handles real aggregate queries and CRUD operations.
3. A Redis cache sits in front of those queries so we can measure the exact difference between a **cached** hit in RAM and an **uncached** database scan.
4. A WebSocket dashboard streams live counters, per-backend distribution, and Chart.js graphs—and saves completed load tests to PostgreSQL so you can compare runs side-by-side.

---

## 2. 5–7 Minute Live Demo Script

1. **Minute 0:00–1:00 — Architecture & Overview:**
   - Open the dashboard, enter `CLOUDPULSE_ACCESS_TOKEN` in the Token modal, and show the **Overview** and **Backend Instances** tabs (`backend-a :8001` and `backend-b :8002` both `HEALTHY`).
2. **Minute 1:00–2:30 — Load Distribution Across Two Targets:**
   - Run `./scripts/smoke_test.sh` (or start a 30s `health_baseline` load test in **Load Testing**).
   - Open **Live Requests** and **Backend Instances** to show both `backend-a` (blue) and `backend-b` (purple) answering ~50/50—even while the browser's single WebSocket is connected to only one backend.
3. **Minute 2:30–4:30 — Cached vs. Uncached Comparison:**
   - In **Redis Cache**, click **Execute Uncached Query** then **Execute Cached Query** twice (showing `MISS` → `HIT` and the measured server speedup).
   - In **Load Testing**, click **Compare Cached vs Uncached** to run two sequential tests sharing a `comparison_group_id`, then select both in history to show the side-by-side table and overlay chart.
4. **Minute 4:30–5:45 — Failure Demo (ALB Target Health):**
   - On **Backend Instances**, click **Simulate 503 (120s)** on `backend-b`.
   - On AWS: show `aws elbv2 describe-target-health` marking `:8002` `unhealthy` and traffic shifting 100% to `backend-a`, then click **Restore Health**. *(If presenting locally on Nginx, stop the `backend-b` container to demonstrate passive failover and explain why.)*
5. **Minute 5:45–6:30 — CloudWatch vs. Application Metrics:**
   - Open **Cloud (AWS)** (on EC2) and contrast 5-minute hypervisor CloudWatch metrics with 1-second FastAPI telemetry.

---

## 3. Why the Three-EC2 Allocation?

- **EC2-1 (`web-tools`):** Static Nginx frontend + Locust load generator (with an Elastic IP so Locust can be allowlisted in the ALB security group).
- **EC2-2 (`app`):** Both backend containers (`backend-a:8001`, `backend-b:8002`), demonstrating ALB multi-port target registration and per-target health checks while keeping tier separation clear.
- **EC2-3 (`data`):** PostgreSQL (EBS-backed) + Redis with **no public IP** and inbound access restricted strictly to `App SG`.

---

## 4. Likely Viva Questions & Short Answers

| # | Question | Short Answer |
| --- | --- | --- |
| 1 | Why two ports on one EC2 instance? | They are two real processes with separate memory, so the ALB distributes requests and checks health per target. It does not give host-level fault tolerance: if EC2-2 dies, both die (Option B puts them on two hosts). |
| 2 | How is this different from Auto Scaling? | Load balancing spreads requests across existing targets; Auto Scaling changes the number of instances automatically from metrics. Auto Scaling is not implemented, only discussed as future work. |
| 3 | Why keep live metrics in Redis instead of Python memory? | Each backend has its own memory, so in-memory counters only see one instance and vanish on restart. Redis is shared by both backends. |
| 4 | Why do Locust and server latencies differ? | Locust measures the full path (network RTT, ALB/Nginx, queueing); FastAPI middleware measures only time inside the Python app. |
| 5 | Why separate monitoring traffic from workload traffic? | Otherwise dashboard polling and ALB health checks would inflate the workload numbers we are measuring. |
| 6 | Why is the live request table sampled? | To bound browser DOM and pipeline load under heavy traffic. Counters stay exact; the table states `"Showing N of M (sampled)"`. |
| 7 | Why is `/api/health` free of database calls? | The ALB polls it every few seconds. If it queried Postgres, a slow DB would mark healthy backends unhealthy. `/api/health/ready` checks DB + Redis separately. |
| 8 | How do you prevent the load tester from being abused? | Token required; target host locked to `LOAD_TEST_TARGET_HOST`; endpoint/method allowlist; caps on users, spawn rate, and duration; Redis lock allowing one run at a time; watchdog auto-stop. |
| 9 | Why isn't the token in the WebSocket URL? | URLs end up in proxy/ALB logs and browser history. Instead, the client sends `{type: "auth", token}` as the first WebSocket frame. |
| 10 | What was the XSS risk and how did you prevent it? | Rendering server strings with `innerHTML` can execute scripts. All dynamic cells are built with `document.createElement` + `textContent`, backed by an enforcing `Content-Security-Policy`. |
| 11 | Why can CloudWatch and the dashboard disagree? | Different granularity (5 min default on CloudWatch vs 1 s in Redis), CloudWatch lag, and different measurement points. Every figure is labelled with its source. |
| 12 | What happens if Redis goes down? | Requests still succeed: metrics are dropped and counted (`metrics_dropped`), the cache is bypassed to PostgreSQL, and the UI shows Redis unhealthy and `-` instead of fake numbers. |
| 13 | How does the failure demo work? | A Redis key (`cp:health_toggle:{target}`) tells the chosen instance to return `503` on `/api/health`; the AWS ALB detects it and stops routing to it. Locally, open-source Nginx only has passive checks, so it reacts to a stopped container. |
| 14 | Why separate `cache:*` and `cp:*` keys in Redis? | So "Clear Cache" (`SCAN cache:*` + `UNLINK`) never wipes metrics, heartbeats, or distributed locks (`cp:*`). |

---

## 5. Honest Limitations & Future Work

- **Limitations:** Single-host backend targets on EC2-2; sampled live request table; approximate histogram percentiles; 5-minute CloudWatch lag; HTTP-only if no domain/ACM certificate; passive local Nginx health checks.
- **Future Work:** Split `backend-a` and `backend-b` onto separate EC2 hosts (Option B) behind an Auto Scaling Group; add Alembic migrations; add Prometheus/OpenTelemetry exporter.
