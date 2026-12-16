# 3. Status Codes

Choosing the right HTTP status code, using the names and meanings from [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110#name-status-codes), and avoiding the common mix-ups: `400` vs `422`, `401` vs `403`, `404` vs `403`, `200` vs `201` vs `204`.

[Back to contents](../README.md#contents)

---

## The short list

Most APIs need only a handful of codes. Use them precisely, because clients, proxies, monitoring and retry logic all depend on the class (`2xx`, `4xx`, `5xx`).

### 2xx: success

| Code | When to use |
| --- | --- |
| `200 OK` | Successful `GET`, or a `PUT`/`PATCH`/`POST` action that returns a body |
| `201 Created` | A new resource was created. Include a `Location` header with its URL and usually the resource in the body |
| `202 Accepted` | The request was accepted for **asynchronous** processing that has not finished. Return a way to check progress (a status URL) |
| `204 No Content` | Success with no body, for example `DELETE`, or an update where you choose not to return the resource |

```http
HTTP/1.1 201 Created
Location: /tasks/task_01JF3ZK8Q2
Content-Type: application/json

{ "id": "task_01JF3ZK8Q2", "title": "Write the API guide", "status": "open" }
```

```http
HTTP/1.1 202 Accepted
Location: /exports/exp_77/status
Content-Type: application/json

{ "id": "exp_77", "status": "queued" }
```

### 3xx: redirection

| Code | When to use |
| --- | --- |
| `301 Moved Permanently` / `308 Permanent Redirect` | The resource has a new permanent URL. `308` guarantees the method and body are kept |
| `302 Found` / `307 Temporary Redirect` | Temporary redirect. `307` keeps the method and body |
| `303 See Other` | After a `POST`, point the client to another resource to `GET` (for example, the result of an async job) |
| `304 Not Modified` | Response to a conditional `GET` when the cached copy is still valid (see [Caching](10-caching-and-conditional-requests.md)) |

Many HTTP clients change `POST` to `GET` when following `301` and `302`, so APIs should prefer `307` and `308`.

### 4xx: the client must change something

| Code | When to use |
| --- | --- |
| `400 Bad Request` | The request is malformed: invalid JSON, wrong types, missing required query parameters |
| `401 Unauthorized` | **Authentication** is missing or invalid (no token, expired token). Must include a `WWW-Authenticate` header |
| `403 Forbidden` | The client is authenticated but **not allowed** to do this |
| `404 Not Found` | The resource does not exist, or you do not want to reveal that it exists |
| `405 Method Not Allowed` | The method is not supported on this resource. Must include an `Allow` header |
| `406 Not Acceptable` | The server cannot produce a representation matching the `Accept` header |
| `409 Conflict` | The request conflicts with the current state: a duplicate unique value, an invalid state transition, an idempotency key still in progress |
| `410 Gone` | The resource existed and was removed permanently, or an API version was retired |
| `412 Precondition Failed` | An `If-Match` or `If-Unmodified-Since` condition failed (the resource changed) |
| `413 Content Too Large` | The request body exceeds the size limit |
| `415 Unsupported Media Type` | The `Content-Type` of the body is not supported |
| `422 Unprocessable Content` | The body is well-formed but semantically invalid: validation errors |
| `428 Precondition Required` | The server requires a conditional request (for example, `If-Match` on updates) |
| `429 Too Many Requests` | Rate limit exceeded. Include `Retry-After` |

### 5xx: the server failed

| Code | When to use |
| --- | --- |
| `500 Internal Server Error` | An unexpected error. Never leak stack traces or SQL to the client |
| `502 Bad Gateway` | An upstream server returned an invalid response |
| `503 Service Unavailable` | Temporarily overloaded or in maintenance. Include `Retry-After` when you can estimate it |
| `504 Gateway Timeout` | An upstream server did not respond in time |

## Common decisions

### `400` or `422`?

A practical, widely used split: **`400`** when the request cannot be parsed or is structurally wrong (malformed JSON, a string where the schema requires an object), **`422`** when it parses fine but fails business or validation rules (email already taken, end date before start date, quantity below 1). Laravel, Rails and many other frameworks return `422` for validation errors. Whatever you choose, use it consistently and return details in a [problem details](04-error-format-problem-details.md) body.

### `401` or `403`?

`401` means "I do not know who you are" (despite its name, it is about **authentication**); the client should log in or refresh its token. `403` means "I know who you are, and you cannot do this"; retrying with the same credentials will not help.

### `403` or `404` for resources the caller cannot see?

If revealing that a resource exists is itself a leak (another tenant's invoice, a private repository), return **`404`** for both "does not exist" and "exists but not yours". Use `403` when the caller can know the resource exists but lacks permission for this action (a viewer trying to delete a project they can see).

### Do not return `200` for errors

An API that returns `200 OK` with `{ "success": false, "error": "Not found" }` breaks HTTP caches (which may cache the error), monitoring (dashboards show no errors), retry logic and generic client libraries. Use the status code for the outcome and the body for details.

---

## Check yourself

### 1. What should a successful `POST /tasks` return? `Junior`

<details>
<summary>Show answer</summary>

`201 Created`, with a `Location` header containing the URL of the new task (`/tasks/task_01JF...`) and, usually, the created resource in the body so the client gets fields set by the server (ID, timestamps, defaults) without another request.

</details>

### 2. A user with a valid token tries to delete a project they can only view. Which status code fits? `Junior`

<details>
<summary>Show answer</summary>

`403 Forbidden`: the user is authenticated, but not authorized for this action. `401` would wrongly suggest that logging in again would help. If the user could not even see the project, `404` would be appropriate to avoid revealing that it exists.

</details>

### 3. When is `202 Accepted` the right response, and what should it include? `Mid`

<details>
<summary>Show answer</summary>

When the server has accepted the request but will process it **asynchronously** (generating a large export, sending a batch of emails, video transcoding). Include a way to track it: a `Location` header or a link to a status resource (`/exports/exp_77/status`), and optionally an estimated completion time. When the job finishes, the status resource can point to the result, or the client can be notified with a webhook.

</details>

### 4. Why should an API avoid `302` redirects for `POST` endpoints? `Senior`

<details>
<summary>Show answer</summary>

For historical reasons, many clients follow `301` and `302` by switching the method to `GET` and dropping the body, so the request the client intended is silently changed. Use `307 Temporary Redirect` or `308 Permanent Redirect`, which require the client to repeat the same method with the same body, or `303 See Other` when you deliberately want the client to `GET` a different resource.

</details>

### 5. Which headers are required with `401`, `405` and `429` responses? `Mid`

<details>
<summary>Show answer</summary>

`401` responses must include **`WWW-Authenticate`** describing the authentication scheme (for example, `WWW-Authenticate: Bearer realm="api"`). `405` responses must include **`Allow`** listing the supported methods. `429` responses should include **`Retry-After`** so clients know when to try again. `503` should include `Retry-After` when the downtime can be estimated.

</details>

---

[&larr; Previous: HTTP Methods and Idempotency](02-http-methods-and-idempotency.md) | [Next: Error Format with Problem Details &rarr;](04-error-format-problem-details.md)
