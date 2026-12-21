# 12. Webhooks

Designing webhooks that integrators can trust: event payloads, delivery and retries, HMAC signatures with replay protection, ordering and duplicates, and what consumers should do.

[Back to contents](../README.md#contents)

---

## What a webhook is

A webhook is an HTTP request **your** system sends to a URL **your customer** registered, when something happens (`invoice.paid`, `task.completed`). It replaces polling: instead of asking "anything new?" every minute, the integrator is told.

Treat webhooks as part of your public API: version them, document every event type and payload, and give integrators tools to test them.

## Event design

```http
POST /webhooks/example HTTP/1.1
Host: customer.example.org
Content-Type: application/json
User-Agent: ExampleWebhooks/1.0
webhook-id: msg_2Lq8dTzX9
webhook-timestamp: 1781568000
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=

{
  "id": "evt_01JF4A7N3K",
  "type": "task.completed",
  "created_at": "2026-12-16T09:30:00Z",
  "data": {
    "id": "task_01JF3ZK8Q2",
    "project_id": "proj_8f14e45f",
    "status": "done"
  }
}
```

- **A unique event ID** that stays the same across retries, so consumers can deduplicate.
- **A `type`** with a consistent `resource.event` naming scheme, and let integrators subscribe to the types they need.
- **A timestamp** of when the event happened.
- **Thin or fat payloads**: a thin event (`{ "id": "task_..." }`) forces the consumer to fetch the current state from your API, which avoids stale data and leaks less if a URL is misconfigured; a fat event (the full resource) saves a request. A common compromise is to include the resource but document that consumers should fetch it when they need the latest state.

The header names above follow the open **Standard Webhooks** specification (`webhook-id`, `webhook-timestamp`, `webhook-signature`); adopting an existing convention means integrators can reuse verification libraries.

## Signatures and replay protection

Integrators must be able to verify that a request came from you and was not modified. Sign each delivery with **HMAC-SHA256** using a per-endpoint secret, over the message ID, timestamp and raw body:

```js run
const { createHmac, timingSafeEqual } = require('node:crypto');

function sign(secret, id, timestamp, rawBody) {
  const signedContent = `${id}.${timestamp}.${rawBody}`;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return 'v1,' + createHmac('sha256', key).update(signedContent).digest('base64');
}

function verify(secret, headers, rawBody, nowSeconds, toleranceSeconds = 300) {
  const id = headers['webhook-id'];
  const timestamp = Number(headers['webhook-timestamp']);
  const signatures = headers['webhook-signature'];
  if (!id || !signatures || !Number.isInteger(timestamp)) return 'missing headers';
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return 'timestamp outside tolerance';

  const expected = Buffer.from(sign(secret, id, timestamp, rawBody));
  // The header may contain several space-separated signatures during secret rotation
  const valid = signatures.split(' ').some((candidate) => {
    const given = Buffer.from(candidate);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return valid ? 'valid' : 'invalid signature';
}

const secret = 'whsec_' + Buffer.from('an example key of 24+ bytes').toString('base64');
const body = JSON.stringify({ id: 'evt_1', type: 'task.completed', data: { id: 'task_1' } });
const sentAt = 1781568000;
const headers = {
  'webhook-id': 'msg_1',
  'webhook-timestamp': String(sentAt),
  'webhook-signature': sign(secret, 'msg_1', sentAt, body),
};

console.log(verify(secret, headers, body, sentAt + 2));                          // → valid
console.log(verify(secret, headers, body.replace('task_1', 'task_2'), sentAt + 2)); // → invalid signature
console.log(verify('whsec_d3Jvbmcga2V5', headers, body, sentAt + 2));            // → invalid signature
console.log(verify(secret, headers, body, sentAt + 3600));                       // → timestamp outside tolerance
console.log(verify(secret, { ...headers, 'webhook-signature': undefined }, body, sentAt + 2)); // → missing headers
```

Key points for the documentation you give integrators:

- in Standard Webhooks, the part of the secret after `whsec_` is **base64**, and the decoded bytes are the HMAC key. Using the text itself as the key gives signatures that the ready-made libraries reject;
- answer a request without the signature headers with `400`; do not let the missing header crash the handler;
- verify against the **raw request body** exactly as received; parsing and re-serializing JSON changes bytes and breaks the signature;
- compare signatures in **constant time** (`timingSafeEqual`, `hash_equals` in PHP);
- reject old timestamps (for example, more than five minutes off) to block **replay attacks**, and remember processed message IDs;
- support **secret rotation**: sign with both old and new secrets for a transition period.

Also: deliver only to `https://` URLs, and protect your sender against **SSRF** by refusing to deliver to private, loopback and link-local addresses (customers control the URL, so an attacker could point it at your internal network).

## Delivery and retries

- Send from a **queue**, never inline in the request that caused the event.
- Treat any **2xx** as success; everything else (including timeouts after a few seconds) as failure.
- **Retry with exponential backoff** over a long window (for example, from seconds to hours, for a day or more), then mark the delivery as failed.
- After repeated failures, **disable the endpoint** and notify the customer instead of retrying forever.
- Provide a **delivery log** with request, response and retry history, a "resend" button, and a way to send test events.

## Ordering and duplicates

Webhooks are delivered **at least once** and **not necessarily in order**: retries, parallel workers and network delays mean `task.updated` can arrive before `task.created`, and the same event can arrive twice. Say so explicitly in your docs, and design for it:

- include the event `id` (for deduplication) and a timestamp or resource version (for ordering);
- consumers that need the current state should fetch the resource from the API rather than trusting event order.

## Consumer checklist

For people receiving webhooks, including from third parties such as payment providers:

1. Verify the signature and timestamp; reject anything else with `400` or `401`.
2. **Respond `2xx` quickly** (within a few seconds), then process asynchronously on a queue.
3. **Deduplicate** by event ID, because the same event may arrive more than once.
4. Make processing **idempotent** and tolerant of out-of-order events.
5. Monitor failures, because the sender will eventually stop retrying.

---

## Check yourself

### 1. Why must a webhook signature be verified against the raw body? `Mid`

<details>
<summary>Show answer</summary>

The signature is computed over the exact bytes the sender transmitted. If the receiver parses the JSON and serializes it again, whitespace, key order or number formatting can change, so the recomputed HMAC no longer matches even for a genuine request. Capture the raw body before any JSON middleware processes it.

</details>

### 2. What does including a timestamp in the signed content protect against? `Mid`

<details>
<summary>Show answer</summary>

Replay attacks. Without it, an attacker who captures one valid delivery could resend it later and it would still verify. Signing the timestamp and rejecting deliveries outside a tolerance window (for example, five minutes) limits the replay window; remembering processed message IDs closes it.

</details>

### 3. Why should a webhook consumer respond quickly and process the event asynchronously? `Junior`

<details>
<summary>Show answer</summary>

Senders apply short timeouts and treat slow responses as failures, which triggers retries and duplicate deliveries, and may eventually disable the endpoint. Acknowledging with `2xx` after verifying and storing (or queueing) the event keeps deliveries reliable, while the real work happens in a background job that can retry on its own terms.

</details>

### 4. Can webhook consumers rely on events arriving in order and exactly once? `Mid`

<details>
<summary>Show answer</summary>

No. Delivery is at least once and ordering is not guaranteed, because of retries, parallel delivery workers and network conditions. Consumers should deduplicate by event ID, use timestamps or versions to ignore stale updates, and fetch the current state from the API when correctness depends on it.

</details>

---

[&larr; Previous: Idempotency Keys](11-idempotency-keys.md) | [Next: File Uploads &rarr;](13-file-uploads.md)
