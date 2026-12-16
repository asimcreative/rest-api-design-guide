# 9. Rate Limiting

Why and how to limit request rates, the common algorithms, how to communicate limits with `429 Too Many Requests`, `Retry-After` and rate limit headers, and how clients should back off.

[Back to contents](../README.md#contents)

---

## Why rate limit

- **Protect availability**: one buggy client in a retry loop should not take the API down for everyone.
- **Fairness** between customers, and enforcement of plan limits.
- **Security**: slow down credential stuffing, enumeration and scraping. Login, password reset and OTP endpoints need much stricter limits than read endpoints.
- **Cost control** for expensive operations (exports, search or third-party API calls, outgoing SMS and email).

Limit by the most specific identity available: API key or user ID for authenticated requests, IP address (with care behind proxies and NAT) for anonymous ones. Different endpoints can have different limits and costs.

## Algorithms

| Algorithm | How it works | Trade-offs |
| --- | --- | --- |
| **Fixed window** | Count requests per calendar window (for example, per minute) | Simple and cheap; allows bursts of up to twice the limit around window edges |
| **Sliding window** | Weight the previous window's count by how much of it overlaps the last 60 seconds, or keep a log of timestamps | Smoother; slightly more state |
| **Token bucket** | A bucket holds up to N tokens, refilled at a steady rate; each request takes a token | Allows controlled bursts and a steady average rate; very common |
| **Leaky bucket / queue** | Requests are processed at a fixed rate | Smooths traffic; adds latency instead of rejecting |

A token bucket with an injected clock, so the behaviour is deterministic:

```js run
function createTokenBucket({ capacity, refillPerSecond }) {
  const buckets = new Map(); // key -> { tokens, updatedAt }

  return function take(key, nowMs) {
    const bucket = buckets.get(key) ?? { tokens: capacity, updatedAt: nowMs };
    const elapsedSeconds = (nowMs - bucket.updatedAt) / 1000;
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSeconds * refillPerSecond);
    bucket.updatedAt = nowMs;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      buckets.set(key, bucket);
      return { allowed: true, remaining: Math.floor(bucket.tokens) };
    }
    buckets.set(key, bucket);
    const retryAfter = Math.ceil((1 - bucket.tokens) / refillPerSecond);
    return { allowed: false, remaining: 0, retryAfter };
  };
}

// 5 requests burst, refilled at 1 request per second
const take = createTokenBucket({ capacity: 5, refillPerSecond: 1 });

const results = [];
for (let i = 0; i < 6; i++) results.push(take('key_123', 0).allowed);
console.log(results.join(' ')); // → true true true true true false

console.log(JSON.stringify(take('key_123', 0)));    // → {"allowed":false,"remaining":0,"retryAfter":1}
console.log(JSON.stringify(take('key_123', 2500))); // → {"allowed":true,"remaining":1}
console.log(take('other_key', 0).remaining);        // → 4
```

In production, keep the counters in a shared store (Redis is the usual choice, with atomic operations or Lua scripts) so all API servers enforce the same limit, and decide what happens if the store is unavailable (fail open for reads, fail closed for sensitive endpoints).

## Communicating limits

When a client exceeds the limit, respond with **`429 Too Many Requests`** ([RFC 6585](https://www.rfc-editor.org/rfc/rfc6585)) and a **`Retry-After`** header ([RFC 9110](https://www.rfc-editor.org/rfc/rfc9110#name-retry-after)) with the number of seconds to wait, plus a problem details body:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 30
Content-Type: application/problem+json

{
  "type": "https://api.example.com/problems/rate-limited",
  "title": "Too many requests.",
  "status": 429,
  "detail": "You have used all 600 requests allowed per minute for this API key. Try again in 30 seconds."
}
```

Also tell well-behaved clients how close they are to the limit on **every** response, so they can slow down before hitting it. There are two conventions:

- The widely deployed, non-standard **`X-RateLimit-*`** headers. Names and semantics vary between providers (especially whether "reset" is seconds remaining or a Unix timestamp), so document yours:

  ```http
  X-RateLimit-Limit: 600
  X-RateLimit-Remaining: 412
  X-RateLimit-Reset: 38
  ```

- The IETF HTTPAPI working group's **`RateLimit-Policy` and `RateLimit`** header fields, which are still an Internet-Draft at the time of writing and have changed shape between draft versions. If you adopt them, follow the latest draft and expect changes.

`429` is for **this client** exceeding **its** quota. If the whole service is overloaded, `503 Service Unavailable` with `Retry-After` is the more accurate response.

## Client-side behaviour

Document what you expect from clients, and follow it in your own SDKs:

- On `429` or `503`, wait for `Retry-After` if present; otherwise use **exponential backoff with jitter** (for example, 1s, 2s, 4s, 8s, each randomized), with a maximum number of attempts.
- Only automatically retry requests that are safe to repeat: idempotent methods, or `POST` with an [idempotency key](11-idempotency-keys.md).
- Spread scheduled jobs instead of running them all at the top of the minute.

---

## Check yourself

### 1. Which status code and header should a rate-limited request get? `Junior`

<details>
<summary>Show answer</summary>

`429 Too Many Requests` with a `Retry-After` header telling the client how many seconds to wait (it may also be an HTTP date), plus a problem details body explaining which limit was hit. Rate limit headers on successful responses help clients avoid the limit in the first place.

</details>

### 2. What is the weakness of a fixed window limiter? `Mid`

<details>
<summary>Show answer</summary>

Bursts at window boundaries: with a limit of 100 per minute, a client can send 100 requests at 12:00:59 and another 100 at 12:01:00, which is 200 requests in two seconds. Sliding windows or token buckets smooth this out.

</details>

### 3. Why should rate limit counters live in a shared store such as Redis? `Mid`

<details>
<summary>Show answer</summary>

An API usually runs on several servers or containers behind a load balancer. If each instance counts in its own memory, a client's effective limit is multiplied by the number of instances and changes when instances scale. A shared, atomic store makes every instance enforce the same limit.

</details>

### 4. Should clients retry a `POST /payments` that received `429`? `Senior`

<details>
<summary>Show answer</summary>

A `429` means the request was rejected before processing, so retrying after `Retry-After` is generally safe. But clients cannot always tell what happened (a timeout or `502` is ambiguous), so payment-like `POST` requests should carry an **idempotency key**. Then any retry, after a `429` or a network failure, cannot create a duplicate payment.

</details>

---

[&larr; Previous: Authentication and Authorization](08-authentication-and-authorization.md) | [Next: Caching and Conditional Requests &rarr;](10-caching-and-conditional-requests.md)
