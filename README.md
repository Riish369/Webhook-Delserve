# Webhook Delivery & Retry Service

A small backend platform that accepts events and reliably delivers them to registered HTTP endpoints. It uses a Node.js API, PostgreSQL for durable records, Redis + BullMQ for background jobs, and a separate Node.js worker for outbound HTTP requests.

## Features

- Register and delete webhook endpoints.
- Publish an event to every active endpoint or a selected set of endpoints.
- Deliver events asynchronously so the API does not wait for destination servers.
- Retry failed requests automatically with exponential backoff.
- Sign each request using HMAC-SHA256.
- Store delivery status, response details, and every delivery attempt.
- Manually retry a delivery after it reaches the failed state.
- Built-in local receiver so you can test the whole flow without another service.
- Docker Compose starts the API, worker, PostgreSQL, and Redis.

## Requirements

- Docker Desktop (or Docker Engine) with Docker Compose.
- Ports `3000`, `5432`, and `6379` available.

You do not need to install Node.js or PostgreSQL locally when using Docker Compose.

## Run it

1. Extract the ZIP.
2. Open a terminal in the extracted `webhook-delivery-service` folder.
3. Run:

```bash
docker compose up --build
```

The first run downloads the images and builds the application, so it may take a few minutes. Keep this terminal open. The API is available at `http://localhost:3000`.

Check it:

```bash
curl http://localhost:3000/health
```

Expected response:

```json
{"status":"ok","service":"webhook-delivery-api","database":"connected","queue":"connected"}
```

## Try the complete delivery flow

The built-in receiver runs inside the API container. The worker can reach it using the Docker service hostname `api`.

### 1. Register a test endpoint

```bash
curl -X POST http://localhost:3000/api/endpoints \
  -H "Content-Type: application/json" \
  -d '{"name":"Local test receiver","url":"http://api:3000/dev/receiver"}'
```

The response includes an endpoint `id` and a signing `secret`. The secret is only returned at creation time. Save it somewhere safe; this demo does not provide a secret-rotation endpoint.

### 2. Publish an event

```bash
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -d '{"eventType":"order.created","payload":{"orderId":"ord_1001","amount":1499,"currency":"INR"}}'
```

The API responds with `202 Accepted` and one or more delivery IDs. A background worker picks up each job and sends the HTTP request.

To target only selected endpoints, include their IDs:

```json
{
  "eventType": "order.created",
  "payload": { "orderId": "ord_1002" },
  "endpointIds": ["YOUR-ENDPOINT-UUID"]
}
```

### 3. Inspect delivery status and attempt history

```bash
curl http://localhost:3000/api/deliveries
curl http://localhost:3000/api/deliveries/DELIVERY_UUID
curl "http://localhost:3000/api/deliveries?status=delivered"
```

The detail endpoint returns the delivery record and its attempt history.

### 4. Inspect what the receiver got

```bash
curl http://localhost:3000/dev/receiver
```

### 5. Test automatic retries

Register an endpoint that returns an error, for example `https://httpbin.org/status/500`, then publish an event. The worker retries the delivery up to the configured attempt limit. You can watch worker output in the Docker terminal.

After a delivery reaches `failed`, manually retry it:

```bash
curl -X POST http://localhost:3000/api/deliveries/DELIVERY_UUID/retry
```

Manual retries create a new queue job while preserving the delivery's historical attempt records.

## API reference

| Method | Route | Purpose |
|---|---|---|
| GET | `/health` | API, database and queue health |
| POST | `/api/endpoints` | Register an endpoint |
| GET | `/api/endpoints` | List endpoints (secrets are never listed) |
| DELETE | `/api/endpoints/:id` | Delete an endpoint |
| POST | `/api/events` | Create an event and queue deliveries |
| GET | `/api/deliveries` | List deliveries; optional `status` and `limit` filters |
| GET | `/api/deliveries/:id` | Get delivery details and attempt history |
| POST | `/api/deliveries/:id/retry` | Manually retry a failed delivery |
| GET | `/dev/receiver` | Inspect locally received test webhooks |
| POST | `/dev/receiver` | Built-in test destination |

## Webhook request format

The worker sends a JSON body similar to:

```json
{
  "id": "EVENT_UUID",
  "type": "order.created",
  "createdAt": "2026-01-01T10:00:00.000Z",
  "data": { "orderId": "ord_1001" }
}
```

Headers include:

- `X-Webhook-Id`: event ID
- `X-Webhook-Delivery`: delivery ID
- `X-Webhook-Event`: event type
- `X-Webhook-Timestamp`: Unix timestamp in seconds
- `X-Webhook-Signature`: `t=TIMESTAMP,v1=HEX_SIGNATURE`

The signature is `HMAC_SHA256(secret, timestamp + "." + exact_request_body)`. A real receiver should verify the signature using the raw request body and reject old timestamps to reduce replay risk. The included demo receiver records requests; it does not verify signatures.

## Configuration

The included `.env` is preconfigured for Docker Compose. Adjust it if required:

| Variable | Default | Meaning |
|---|---:|---|
| `PORT` | `3000` | API port inside container |
| `DATABASE_URL` | Compose PostgreSQL URL | PostgreSQL connection string |
| `REDIS_HOST` | `redis` | Redis hostname in Compose |
| `REDIS_PORT` | `6379` | Redis port |
| `WEBHOOK_TIMEOUT_MS` | `10000` | Outbound request timeout |
| `MAX_DELIVERY_ATTEMPTS` | `5` | Attempts per queued job, including the first attempt |
| `BASE_RETRY_DELAY_MS` | `2000` | Initial exponential backoff delay |

With the defaults, retries are scheduled with an exponential backoff (approximately 2, 4, 8, and 16 seconds). BullMQ owns the actual retry scheduling.

## Useful commands

```bash
# Stop containers

docker compose down

# Stop containers and delete the local PostgreSQL volume (DELETES ALL PROJECT DATA)

docker compose down -v

# Rebuild after changing application code

docker compose up --build

# View API logs

docker compose logs -f api

# View worker logs

docker compose logs -f worker
```

## Project structure

```text
src/
  config/       Environment configuration
  db/           PostgreSQL connection pool
  middleware/   Express error handling
  queues/       Redis connection and BullMQ queue
  routes/       HTTP route definitions
  services/     Endpoint, event and delivery business logic
  utils/        IDs and input validation
  workers/      Background delivery processor
postgres/
  init.sql      Database schema and indexes
```

## Important design decisions

1. **API and worker are separate processes.** The API accepts work quickly; the worker handles slow or unreliable destination servers.
2. **PostgreSQL is the source of truth.** Events, deliveries and attempts remain inspectable even after queue jobs are cleaned up.
3. **Redis is the job transport, not permanent storage.** BullMQ schedules background work and retries; PostgreSQL stores application history.
4. **Retries are at-least-once.** A receiver may get the same event more than once (for example, if it processed a request but the response was lost). Receivers should use the delivery or event ID for idempotency.
5. **HMAC authenticates the payload.** The receiver can verify that the body was signed by a party holding the endpoint secret and was not modified in transit.
6. **A transaction creates the event and its delivery records.** Queue jobs are added after the database transaction commits. For a production-grade system, consider the transactional outbox pattern to close the small failure window between committing database rows and publishing queue jobs.

## Scope and production hardening

This is a learning/portfolio project, not a hardened public SaaS. It intentionally has no user authentication or multi-tenant authorization. Do not expose it publicly as-is. Before production use, add authentication, authorization, endpoint ownership, secret rotation, SSRF protections (including DNS/IP validation and redirect restrictions), rate limits, request-size controls, queue/database observability, and a transactional outbox. The built-in `/dev/receiver` is for local testing only.

## Interview topics to understand

- Why use a queue instead of making outbound HTTP calls inside the event API request?
- What is the difference between a queue and a database?
- What is exponential backoff, and why is it useful?
- Why can webhook delivery be at-least-once rather than exactly-once?
- What is idempotency, and how should a receiver implement it?
- How does HMAC-SHA256 signing work?
- What happens if Redis is unavailable after the event has been committed?
- What is the transactional outbox pattern?
- Why are delivery attempts stored separately from the current delivery status?
