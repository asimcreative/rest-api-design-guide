# 10. Caching and Conditional Requests

HTTP caching for APIs with `Cache-Control` ([RFC 9111](https://www.rfc-editor.org/rfc/rfc9111)), validators (`ETag`, `Last-Modified`), conditional `GET` with `304 Not Modified`, and optimistic concurrency control with `If-Match` and `412 Precondition Failed`.

[Back to contents](../README.md#contents)

---

## Cache-Control for API responses

`Cache-Control` tells browsers, CDNs and proxies whether and how long they may reuse a response.

| Directive | Meaning |
| --- | --- |
| `max-age=60` | Fresh for 60 seconds in any cache |
| `s-maxage=300` | Overrides `max-age` for **shared** caches (CDNs, proxies) |
| `public` | Shared caches may store it, even for authenticated requests |
| `private` | Only the end user's own cache (the browser) may store it |
| `no-cache` | May be stored, but must be **revalidated** with the server before every reuse |
| `no-store` | Must not be stored anywhere (sensitive data) |
| `must-revalidate` | Once stale, must not be used without successful revalidation |
| `stale-while-revalidate=30` | May serve a stale copy for 30 seconds while revalidating in the background ([RFC 5861](https://www.rfc-editor.org/rfc/rfc5861)) |
| `immutable` | Will never change while fresh, so do not revalidate ([RFC 8246](https://www.rfc-editor.org/rfc/rfc8246)); for versioned URLs |

Sensible defaults for an API:

```http
# Public reference data (countries, currencies, a public product catalogue)
Cache-Control: public, max-age=300, stale-while-revalidate=60

# User-specific data: cache in the browser only, always check freshness
Cache-Control: private, no-cache

# Secrets, tokens, personal or financial data
Cache-Control: no-store
```

If a response varies by a request header (language, encoding, sometimes `Authorization`), say so with **`Vary`** (`Vary: Accept-Language`), so caches do not serve one user's variant to another. Be very careful with `public` on authenticated endpoints: a CDN misconfiguration can serve one customer's data to another.

## Validators: ETag and Last-Modified

A **validator** lets a client ask "has this changed since my copy?" without downloading it again.

- **`ETag`**: an opaque identifier of a specific version of the representation, such as a hash of the response body or a version number: `ETag: "3f9a1c"`. A **weak** ETag (`W/"3f9a1c"`) means "semantically equivalent", not byte-for-byte identical.
- **`Last-Modified`**: the time of the last change. It only has one-second resolution, so ETags are more precise.

## Conditional GET: `If-None-Match` and `304`

The client sends the validator it has; if nothing changed, the server answers `304 Not Modified` with no body, saving bandwidth (and, if the check is cheap, server work):

```http
GET /projects/proj_8f14e45f HTTP/1.1
If-None-Match: "3f9a1c"

HTTP/1.1 304 Not Modified
ETag: "3f9a1c"
Cache-Control: private, no-cache
```

## Optimistic concurrency: `If-Match` and `412`

Two users load the same task, both edit it, both save. Without protection, the second save silently overwrites the first one (a **lost update**). With **`If-Match`**, each update says "apply this only if the resource is still at the version I loaded":

```http
PATCH /tasks/task_01JF3ZK8Q2 HTTP/1.1
If-Match: "v7"
Content-Type: application/merge-patch+json

{ "title": "Updated title" }

HTTP/1.1 412 Precondition Failed
Content-Type: application/problem+json

{ "type": "https://api.example.com/problems/stale-version", "title": "The resource was modified by someone else.", "status": 412 }
```

The client then reloads the resource, merges or asks the user, and retries. To make clients use preconditions, an API can reject unconditional updates with **`428 Precondition Required`**.

Note the comparison rules: `If-None-Match` uses **weak** comparison (`W/"v7"` matches `"v7"`), while `If-Match` uses **strong** comparison, so weak ETags never satisfy `If-Match`.

```js run
const { createHash } = require('node:crypto');

const etagFor = (resource) => `"${createHash('sha256').update(JSON.stringify(resource)).digest('base64url').slice(0, 16)}"`;
const opaque = (tag) => tag.replace(/^W\//, '');

// If-None-Match: weak comparison; "*" matches any current representation
function weakMatch(header, etag) {
  return header.split(',').map((t) => t.trim()).some((t) => t === '*' || opaque(t) === opaque(etag));
}

// If-Match: strong comparison; weak tags never match
function strongMatch(header, etag) {
  return header.split(',').map((t) => t.trim()).some((t) => t === '*' || (!t.startsWith('W/') && !etag.startsWith('W/') && t === etag));
}

let task = { id: 'task_1', title: 'Write docs', version: 7 };
const loadedEtag = etagFor(task);

function conditionalGet(ifNoneMatch) {
  const etag = etagFor(task);
  return ifNoneMatch && weakMatch(ifNoneMatch, etag) ? 304 : 200;
}

function conditionalPatch(ifMatch, changes) {
  if (!ifMatch) return 428;
  if (!strongMatch(ifMatch, etagFor(task))) return 412;
  task = { ...task, ...changes, version: task.version + 1 };
  return 200;
}

console.log(conditionalGet(loadedEtag));              // → 304
console.log(conditionalGet(`W/${loadedEtag}`));       // → 304
console.log(conditionalPatch(undefined, {}));         // → 428
console.log(conditionalPatch(loadedEtag, { title: 'Write the API guide' })); // → 200
console.log(conditionalPatch(loadedEtag, { title: 'A conflicting edit' }));  // → 412
console.log(conditionalGet(loadedEtag));              // → 200
```

In a database-backed API, a `version` column or the `updated_at` timestamp makes a cheap ETag, and the update can be made atomic with `UPDATE tasks SET ..., version = version + 1 WHERE id = ? AND version = ?`, checking that one row was affected.

---

## Check yourself

### 1. What is the difference between `no-cache` and `no-store`? `Junior`

<details>
<summary>Show answer</summary>

`no-cache` allows caches to store the response but requires them to **revalidate** it with the server (for example, with `If-None-Match`) before every reuse. `no-store` forbids storing the response at all, which is what you want for sensitive data such as tokens or personal financial details.

</details>

### 2. How does an ETag save bandwidth on repeated `GET` requests? `Junior`

<details>
<summary>Show answer</summary>

The client stores the ETag from the first response and sends it back in `If-None-Match`. If the resource has not changed, the server replies `304 Not Modified` with no body, and the client reuses its cached copy. Only changed resources are transferred again.

</details>

### 3. How do you prevent lost updates when two clients edit the same resource? `Mid`

<details>
<summary>Show answer</summary>

Use optimistic concurrency control: return an `ETag` (or version) with the resource, require clients to send it back in `If-Match` on `PUT`/`PATCH`/`DELETE`, and reject the request with `412 Precondition Failed` if the current version differs. Optionally reject updates without `If-Match` using `428 Precondition Required`. On the database side, make the check and the update atomic.

</details>

### 4. Why is `Cache-Control: public` risky on authenticated endpoints? `Senior`

<details>
<summary>Show answer</summary>

`public` allows shared caches (CDNs, corporate proxies) to store the response and serve it to other users. If the response contains user-specific data and the cache key does not include the user's identity, one customer can receive another customer's data. Use `private` (or `no-store`) for user-specific responses, and only use `public` for data that is identical for everyone.

</details>

---

[&larr; Previous: Rate Limiting](09-rate-limiting.md) | [Next: Idempotency Keys &rarr;](11-idempotency-keys.md)
