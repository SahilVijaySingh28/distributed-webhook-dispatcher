# Distributed Webhook Dispatcher

A backend service that queues webhook events for asynchronous delivery, retries temporary failures using exponential backoff, and limits outgoing requests per destination hostname.

## Live deployment

- API base URL: <https://distributed-webhook-dispatcher-zk8e.onrender.com/>
- Dispatch endpoint: `POST https://distributed-webhook-dispatcher-zk8e.onrender.com/api/webhooks/dispatch`

The health check returns a JSON response with `"status": "running"` when the service is available.

## Testing the API

The commands below use cURL in Bash (including Git Bash on Windows). Open the base URL first to wake the Render free-tier service before measuring response times.

### 1. Successful webhook delivery

Create a unique receiver URL at [Webhook.site](https://webhook.site/) and replace `YOUR_UNIQUE_ID` in the command with your own ID.

```bash
curl -i -X POST https://distributed-webhook-dispatcher-zk8e.onrender.com/api/webhooks/dispatch \
  -H 'Content-Type: application/json' \
  -d '{"destinationUrl":"https://webhook.site/YOUR_UNIQUE_ID","eventId":"evt_123456","payload":{"event":"user.signup","userId":"usr_999"}}'
```

Expected response: `202 Accepted`

```json
{
  "status": "queued",
  "jobId": "1"
}
```

The job ID will vary. Check Webhook.site to confirm that the worker delivered the `payload` object. A `202` response confirms queueing, not successful delivery.

### 2. Request validation

```bash
curl -i -X POST https://distributed-webhook-dispatcher-zk8e.onrender.com/api/webhooks/dispatch \
  -H 'Content-Type: application/json' \
  -d '{"destinationUrl":"invalid-url","eventId":"","payload":123}'
```

Expected response: `400 Bad Request`. Invalid requests are not queued.

### 3. Retry and non-blocking behaviour

```bash
curl -i -w '\nAPI response time: %{time_total}s\n' \
  -X POST https://distributed-webhook-dispatcher-zk8e.onrender.com/api/webhooks/dispatch \
  -H 'Content-Type: application/json' \
  -d '{"destinationUrl":"https://httpbin.org/status/500","eventId":"evt_retry_test","payload":{"event":"test.retry"}}'
```

Repeat the command with the following destination URLs (or equivalent public test receivers you control):

| Destination URL | Expected behaviour |
| --- | --- |
| `https://httpbin.org/status/500` | Three retries after the initial attempt, with delays of 2, 4 and 8 seconds if failures persist. |
| `https://httpbin.org/status/429` | Same retry policy for HTTP 429. |
| `https://httpbin.org/delay/20` | Requests exceeding the 15-second timeout are retried. |
| `https://httpbin.org/delay/10` | API returns 202 without waiting for the 10-second downstream response. |

External test services may return different statuses or delays. A timeout test is confirmed only when an actual timeout occurs. Inspect worker logs to verify attempts and timestamps.

### 4. Rate limiting

Send eight concurrent jobs to your own Webhook.site receiver:

```bash
for i in {1..8}; do
  curl -sS -X POST https://distributed-webhook-dispatcher-zk8e.onrender.com/api/webhooks/dispatch \
    -H 'Content-Type: application/json' \
    -d "{\"destinationUrl\":\"https://webhook.site/YOUR_UNIQUE_ID\",\"eventId\":\"evt_batch_$i\",\"payload\":{\"number\":$i}}" &
done
wait
```

All valid requests should be accepted. The token bucket permits an initial burst of up to five deliveries and replenishes one token per second. Excess deliveries are delayed until a token is available. Check receiver timestamps and worker logs. Different destination hostnames have independent buckets.

### Delivery logs and local testing

Delivery attempts are recorded as structured JSON in Render Logs, including the job ID, event ID, timestamp, attempt count, HTTP response code and status (`success`, `retrying` or `failed`). Timeouts have no HTTP response code (`null`). Render dashboard logs are private; reviewers can view their own terminal logs by running the project locally:

#### Render log evidence

After running each test, paste the actual matching Render log lines in the relevant block below. Include all lines with the same `jobId` so the attempt sequence is visible. Redact any private data before sharing. Do not copy the example text as if it were a real test result.

**Successful delivery** (`delivery_started`, followed by `success`):

```jsonl
{"timestamp":"2026-11-27T11:03:57.977Z","jobId":"31","eventId":"evt_123456","attempt":1,"status":"delivery_started"}
{"timestamp":"2026-11-27T11:03:58.552Z","jobId":"31","eventId":"evt_123456","attempt":1,"maxAttempts":4,"responseCode":200,"status":"success","error":null,"durationMs":575,"retryDelayMs":null}
```

![Render logs showing successful webhook delivery](docs/screenshots/successful-delivery.png)

**HTTP 5xx retry** (for example, HTTP 500; include each attempt through success or final failure):

The screenshot shows four attempts for job `32`, each returning HTTP `500`. The first three are logged as `retrying` with backoff delays of 2, 4 and 8 seconds; the final attempt is `failed`.

![Render logs showing retries exhausted for HTTP 500](docs/screenshots/retry-http-500.png)

**HTTP 429 retry** (include each attempt through success or final failure):

The screenshot shows four attempts for job `33`, each returning HTTP `429`, followed by a final `failed` status after the 2, 4 and 8 second retry delays.

![Render logs showing retries exhausted for HTTP 429](docs/screenshots/retry-http-429.png)

**Timeout and retries (verified with a temporary 5-second timeout)**:

The screenshot shows four attempts for job `39`. Attempts 1–3 timed out with `responseCode: null` and `status: "retrying"`, using retry delays of 2, 4 and 8 seconds; the final attempt timed out and was marked `failed`. This test used `WEBHOOK_TIMEOUT_MS=5000` so the 10-second destination delay would exceed the timeout. Restore the production setting to `15000` (or remove the override) before evaluator traffic.

![Render logs showing webhook timeout retries](docs/screenshots/timeout-retries.png)

**Rate limiting**:

The logs show jobs delayed with `status: "rate_limited"` and a `retryAfterMs` value when the destination bucket is empty. The delayed jobs are subsequently picked up and delivered successfully.

![Render logs showing rate-limited jobs being delayed](docs/screenshots/rate-limit-delayed-1.png)

![Render logs showing delayed jobs resuming and completing](docs/screenshots/rate-limit-delayed-2.png)

**Non-blocking delivery**:

The API returned `202 Accepted` in about `0.344` seconds while the worker's downstream request completed successfully after about `10.66` seconds.

![curl output showing 202 Accepted in about 0.344 seconds](docs/screenshots/nonblocking-response-202.png)

![Render log showing downstream delivery completed after about 10.66 seconds](docs/screenshots/nonblocking-delivery-10s.png)

**Validation rejection** (validation happens before queueing, so no worker delivery log is expected):

The invalid request returned `400 Bad Request` with validation errors for `destinationUrl`, `eventId` and `payload`.

![curl output showing validation errors and HTTP 400](docs/screenshots/validation-400.png)

The response body was:

```json
{
  "status": "error",
  "message": "Validation failed",
  "errors": [
    {
      "field": "destinationUrl",
      "message": "Destination URL must use HTTP or HTTPS"
    },
    {
      "field": "eventId",
      "message": "Event ID is required"
    },
    {
      "field": "payload",
      "message": "Invalid input: expected record, received number"
    }
  ]
}
```

```bash
git clone https://github.com/SahilVijaySingh28/distributed-webhook-dispatcher.git
cd distributed-webhook-dispatcher
npm ci
cp .env.example .env
```

Set `REDIS_URL` in `.env` to your own BullMQ-compatible Redis TCP/TLS connection URL (not the REST URL). Use a separate Redis database for local testing. Keep the other settings in `.env.example` unchanged.

```bash
npm start
```

Repeat the cURL tests using `http://127.0.0.1:3000` instead of the Render base URL. Do not share or commit Redis credentials.


## Architecture

```mermaid
flowchart TD
    C[Client / Postman / cURL]
    subgraph R[Render - Node.js service]
        A[Express API + Zod validation]
        W[BullMQ background worker]
        L[Redis token bucket check]
        H[Axios HTTP delivery]
        J[Structured delivery logs]
    end
    subgraph U[Upstash Redis]
        Q[(BullMQ job queue and states)]
        T[(Per-hostname token buckets)]
    end
    D[Destination webhook receiver]
    C -->|POST event| A
    A -->|Enqueue job| Q
    Q -->|Job ID| A
    A -->|202 Accepted| C
    Q -->|Claim job asynchronously| W
    W --> L
    L <-->|Atomic Lua operation| T
    L -->|No token: delay job| Q
    L -->|Token granted| H
    H -->|POST payload| D
    D -->|HTTP response| H
    H -->|Result or timeout| W
    W -->|Record attempt| J
    W -->|Complete, fail or retry after 2 / 4 / 8 s| Q
```

### Architectural choices

- **Background execution:** Express validates each request, adds the job to BullMQ and returns `202 Accepted` once Redis confirms enqueueing. The worker processes jobs independently of the API response, using Axios to deliver the payload. The API and worker run in the same Render service.
- **State persistence:** BullMQ stores job data and waiting, active, delayed, completed and failed states in Upstash Redis instead of application memory. Retained jobs can resume after an application restart, subject to Redis availability and persistence. Rate-limit state is also shared in Redis.
- **Error handling:** Invalid requests return `400`; queue failures return `503`. HTTP 5xx, HTTP 429 and request timeouts trigger up to three retries after the initial attempt, with exponential backoff of 2, 4 and 8 seconds. Successful HTTP 2xx responses complete the job; non-retryable errors or exhausted attempts mark it as failed. Each delivery outcome is logged as structured JSON.
- **Rate limiting:** An atomic Redis Lua token bucket is maintained per destination hostname (capacity 5, refill 1 token/second). When the bucket is empty, BullMQ delays the job without consuming a delivery retry.

Render's free-tier service may sleep when idle; background processing pauses during sleep and resumes when the service wakes, provided Redis retains the pending jobs.
