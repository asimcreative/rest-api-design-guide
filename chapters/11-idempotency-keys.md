# 11. Idempotency Keys

How to make non-idempotent requests such as `POST /payments` safe to retry with an `Idempotency-Key` header: client and server responsibilities, storing and replaying responses, and the edge cases (reused keys, concurrent requests, expiry).

[Back to contents](../README.md#contents)

---

## The problem

A client sends `POST /payments`. The network times out. Did the payment happen? The client cannot know: the request may have failed before reaching the server, or succeeded and the response got lost. Retrying a plain `POST` risks charging the customer twice; not retrying risks never charging them.

## The pattern

The client generates a **unique key per logical operation** (a UUID) and sends it with the request. The server remembers the key and the result; a retry with the same key returns the **stored result** instead of performing the operation again.

```http
POST /payments HTTP/1.1
Idempotency-Key: 8e03978e-40d5-43e8-bc93-6894a57f9324
Content-Type: application/json

{ "order_id": "ord_123", "amount": 149900, "currency": "PKR" }
```

The `Idempotency-Key` header is being standardized by the IETF HTTPAPI working group (an Internet-Draft at the time of writing) and the pattern is used by major payment APIs. The behaviour below follows that draft.

## Server responsibilities

1. **Require the key** on endpoints where duplicates are harmful (payments, orders, sending messages). Missing key: `400 Bad Request`.
2. **Scope keys** to the client (API key or account), so two customers cannot collide.
3. **Store a fingerprint of the request** (a hash of method, path and body) with the key.
4. **First request with a key**: record it as "in progress" atomically (a unique constraint or an atomic `SET NX` in Redis), process the request, then store the status code and response body.
5. **Same key, same fingerprint, finished**: return the **stored response** (same status code and body), optionally with a header indicating it was replayed.
6. **Same key, still in progress**: return `409 Conflict`; the client should retry later.
7. **Same key, different fingerprint**: the client reused a key for a different request. Return `422 Unprocessable Content` with a problem details body.
8. **Expire keys** after a documented period (24 hours is common) and document it.

Decide which outcomes are stored. Successful responses and deterministic client errors (validation failures) are usually stored; for server errors (`5xx`), many APIs release the key so the client can retry with the same key. Release it on an unexpected exception too: a key left "in progress" answers every retry with `409`. Only release a key when you know the work was rolled back; if the payment may have gone through, keep the key and resolve the outcome first.

```js run
const { createHash } = require('node:crypto');

const records = new Map(); // in production: a database table or Redis, with expiry
let paymentsCreated = 0;

const fingerprint = (method, path, body) =>
  createHash('sha256').update(`${method} ${path} ${JSON.stringify(body)}`).digest('hex');

async function handle({ clientId, key, method, path, body }, processRequest) {
  if (!key) return { status: 400, body: { title: 'Idempotency-Key header is required.' } };

  const recordKey = `${clientId}:${key}`;
  const print = fingerprint(method, path, body);
  const existing = records.get(recordKey);

  if (existing) {
    if (existing.fingerprint !== print) return { status: 422, body: { title: 'Idempotency key reused with a different request.' } };
    if (existing.state === 'in_progress') return { status: 409, body: { title: 'A request with this key is still being processed.' } };
    return { ...existing.response, replayed: true };
  }

  records.set(recordKey, { fingerprint: print, state: 'in_progress' }); // must be atomic in production
  let response;
  try {
    response = await processRequest(body);
  } finally {
    // Crashed or 5xx: release the key, or every retry gets 409 until the record expires
    if (!response || response.status >= 500) records.delete(recordKey);
    else records.set(recordKey, { fingerprint: print, state: 'done', response });
  }
  return response;
}

const createPayment = async (body) => {
  paymentsCreated++;
  return { status: 201, body: { id: `pay_${paymentsCreated}`, amount: body.amount } };
};

async function main() {
  const request = { clientId: 'acct_1', key: 'key-abc', method: 'POST', path: '/payments', body: { amount: 149900 } };

  const first = await handle(request, createPayment);
  const retry = await handle(request, createPayment);
  console.log(first.status, first.body.id);                    // → 201 pay_1
  console.log(retry.status, retry.body.id, retry.replayed);    // → 201 pay_1 true

  const reused = await handle({ ...request, body: { amount: 999 } }, createPayment);
  console.log(reused.status);                                  // → 422

  const otherClient = await handle({ ...request, clientId: 'acct_2' }, createPayment);
  console.log(otherClient.body.id, 'payments created:', paymentsCreated); // → pay_2 payments created: 2

  // Concurrent duplicate while the first is still running
  const slow = (body) => new Promise((resolve) => setTimeout(() => resolve(createPayment(body)), 20));
  const concurrent = { ...request, key: 'key-xyz' };
  const [a, b] = await Promise.all([handle(concurrent, slow), handle(concurrent, slow)]);
  console.log(a.status, b.status);                             // → 201 409

  // The first attempt crashes; the retry with the same key must be able to run
  const failing = { ...request, key: 'key-err' };
  const crash = async () => { throw new Error('database unavailable'); };
  await handle(failing, crash).catch((error) => console.log(error.message)); // → database unavailable
  console.log((await handle(failing, createPayment)).status);  // → 201
}
main();
```

## Client responsibilities

- Generate a **new key for each logical operation** (one checkout = one key) and **reuse the same key for every retry** of that operation.
- Retry with backoff on network errors, timeouts, `409` (in progress) and `5xx`; do not retry `4xx` validation errors with the same key and a changed body.
- Never reuse a key for a different request.

## Implementation notes

- Wrap the business operation and the stored result in the **same database transaction** where possible, so a crash cannot leave a payment without its idempotency record (or the reverse).
- Store enough of the response to replay it faithfully (status, relevant headers such as `Location`, body).
- Idempotency keys protect against **duplicate requests**, not against **duplicate intents**: a user clicking "Pay" twice in two different sessions produces two keys. Add business-level uniqueness too (for example, one successful payment per order).

---

## Check yourself

### 1. Why are idempotency keys needed for `POST` but not for `PUT`? `Junior`

<details>
<summary>Show answer</summary>

`PUT` is idempotent by definition: repeating it sets the resource to the same state, so a retry is harmless. `POST` is not idempotent: each request may create a new resource or trigger a new side effect, so a retry after an ambiguous failure could create a duplicate. The key gives the server a way to recognize a retry of the same operation.

</details>

### 2. What should the server return when a key is reused with a different request body? `Mid`

<details>
<summary>Show answer</summary>

An error, not the stored response, because the client is misusing the key and the stored result does not correspond to this request. The IETF draft suggests `422 Unprocessable Content` with a problem details body explaining that the key was already used for a different request. Detect it by storing a fingerprint (hash) of the original request with the key.

</details>

### 3. How should the server handle two simultaneous requests with the same key? `Senior`

<details>
<summary>Show answer</summary>

Only one may proceed. Claim the key atomically before processing (a unique constraint insert, `SET key value NX` in Redis, or a lock), mark it as in progress, and respond to the concurrent duplicate with `409 Conflict` so the client retries later and then receives the stored result. A check-then-insert without atomicity would let both requests through.

</details>

### 4. Does an idempotency key stop a customer from paying twice for the same order? `Mid`

<details>
<summary>Show answer</summary>

Only for retries of the same request. If the customer starts checkout twice (two tabs, two devices), the client generates two different keys, and both payments are legitimate requests from the API's point of view. Prevent duplicate business outcomes with domain rules, such as a unique constraint on successful payments per order or checking the order status inside the transaction.

</details>

---

[&larr; Previous: Caching and Conditional Requests](10-caching-and-conditional-requests.md) | [Next: Webhooks &rarr;](12-webhooks.md)
