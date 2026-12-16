# 2. HTTP Methods and Idempotency

What each HTTP method means according to [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110), which methods are safe and idempotent, `PUT` vs `PATCH`, and why idempotency matters for retries.

[Back to contents](../README.md#contents)

---

## The methods you will use

| Method | Meaning | Safe | Idempotent | Typical success status |
| --- | --- | --- | --- | --- |
| `GET` | Read a resource or collection | Yes | Yes | `200 OK` |
| `HEAD` | Like `GET`, headers only | Yes | Yes | `200 OK` |
| `OPTIONS` | Describe communication options (also used for CORS preflight) | Yes | Yes | `204 No Content` or `200 OK` |
| `POST` | Process the enclosed data: usually create a subordinate resource or trigger an action | No | **No** | `201 Created`, `200 OK`, `202 Accepted` |
| `PUT` | Create or **replace** the resource at this URL with the enclosed representation | No | Yes | `200 OK`, `204 No Content`, `201 Created` |
| `PATCH` | Apply a **partial modification** ([RFC 5789](https://www.rfc-editor.org/rfc/rfc5789)) | No | Not guaranteed | `200 OK`, `204 No Content` |
| `DELETE` | Remove the association between the URL and the resource | No | Yes | `204 No Content`, `200 OK`, `202 Accepted` |

## Safe and idempotent, precisely

- **Safe** methods are read-only from the client's point of view: the client does not request any state change. Servers may still log, count or cache, but a safe request must not, for example, delete data. Crawlers, prefetchers and link previews call `GET` freely, which is why `GET /tasks/42/delete` is dangerous.
- **Idempotent** methods have the same **intended effect on the server** whether a request is sent once or many times. The **response** may differ: the first `DELETE /tasks/42` returns `204`, a repeat may return `404`, but the server state (task 42 is gone) is the same.

Idempotency is what makes **automatic retries** safe. If a connection drops after sending `PUT` or `DELETE`, the client (or a proxy) can resend it. Retrying a `POST` might create a second order or charge a card twice, which is why `POST` endpoints that must be retry-safe use [idempotency keys](11-idempotency-keys.md).

## `PUT` vs `PATCH`

- **`PUT`** sends the **complete** new representation. Fields you leave out are removed or reset to defaults. Because the result does not depend on the current state, `PUT` is idempotent.
- **`PATCH`** sends **instructions for changing** the resource. Two common formats:
  - **JSON Merge Patch** ([RFC 7396](https://www.rfc-editor.org/rfc/rfc7396), `application/merge-patch+json`): send only the fields to change; `null` means "remove this field". Simple and covers most needs.
  - **JSON Patch** ([RFC 6902](https://www.rfc-editor.org/rfc/rfc6902), `application/json-patch+json`): an array of operations (`add`, `remove`, `replace`, `move`, `copy`, `test`). Precise, supports array edits and conditional `test` operations.

```http
PATCH /tasks/task_01JF3ZK8Q2 HTTP/1.1
Content-Type: application/merge-patch+json

{ "status": "done", "due_on": null }
```

`PATCH` is not idempotent by definition: an operation like "append to this list" or "increment a counter" gives a different result each time. A merge patch that only sets fields to fixed values is idempotent in practice. Many APIs accept a plain `application/json` body for `PATCH` with merge semantics; if you do, document it.

The difference in a few lines, with an in-memory store:

```js run
const store = new Map();
let nextId = 1;

function post(collection, body) {
  const id = String(nextId++);
  store.set(`${collection}/${id}`, { id, ...body });
  return id;
}

function put(path, body) {
  store.set(path, { ...body }); // full replacement
}

function patch(path, changes) {
  const current = store.get(path);
  store.set(path, { ...current, ...changes }); // partial update
}

// A client retries each request three times (for example, after timeouts)
for (let i = 0; i < 3; i++) post('tasks', { title: 'Pay invoice' });
for (let i = 0; i < 3; i++) put('tasks/100', { title: 'Renew domain', status: 'open' });
for (let i = 0; i < 3; i++) patch('tasks/100', { status: 'done' });

console.log('tasks after 3 POSTs:', [...store.keys()].filter((k) => k !== 'tasks/100').length); // → tasks after 3 POSTs: 3
console.log(JSON.stringify(store.get('tasks/100'))); // → {"title":"Renew domain","status":"done"}

put('tasks/100', { title: 'Renew domain' }); // PUT without status: the field is gone
console.log(JSON.stringify(store.get('tasks/100'))); // → {"title":"Renew domain"}
```

## Other method rules worth following

- **Never change state with `GET`.** It breaks caching, prefetching and CSRF protections that assume safe methods.
- **Do not send a body with `GET`.** RFC 9110 says such content has no generally defined semantics, and many proxies and libraries drop it. For complex searches, use query parameters, or `POST /tasks/search` returning `200`. (A new `QUERY` method for safe requests with a body is being standardized; check support before relying on it.)
- **Respond `405 Method Not Allowed` with an `Allow` header** when a resource does not support a method: `Allow: GET, PATCH, DELETE`.
- **`HEAD` and `OPTIONS`** usually come for free from your framework; make sure `HEAD` returns the same headers as `GET`.

---

## Check yourself

### 1. What is the difference between a safe and an idempotent method? `Junior`

<details>
<summary>Show answer</summary>

A **safe** method does not request any state change (`GET`, `HEAD`, `OPTIONS`, `TRACE`). An **idempotent** method may change state, but sending it several times has the same intended effect as sending it once (`PUT`, `DELETE`, plus all safe methods). Every safe method is idempotent; `PUT` and `DELETE` are idempotent but not safe; `POST` is neither.

</details>

### 2. A repeated `DELETE /tasks/42` returns `404` the second time. Is `DELETE` still idempotent? `Mid`

<details>
<summary>Show answer</summary>

Yes. Idempotency is defined by the **effect on server state**, not by identical responses. After one or many deletes, task 42 does not exist. Returning `404` (or `204` again) on the repeat is acceptable; pick one behaviour and document it.

</details>

### 3. When would you use `PUT` instead of `PATCH`? `Mid`

<details>
<summary>Show answer</summary>

Use `PUT` when the client has the **full representation** and wants to replace the resource, or to create a resource at a client-chosen URL (`PUT /users/42/avatar`, `PUT /settings/notifications`). Use `PATCH` to change **some fields** without sending everything, which avoids overwriting fields the client did not intend to touch (and reduces lost updates when combined with `If-Match`).

</details>

### 4. Why is a JSON Merge Patch with `{ "tags": ["urgent"] }` not a good way to add one tag? `Senior`

<details>
<summary>Show answer</summary>

Merge Patch **replaces arrays entirely**: the result is a task with only the `urgent` tag, losing any existing tags. To add or remove single items, use JSON Patch (`{ "op": "add", "path": "/tags/-", "value": "urgent" }`), model tags as a sub-resource (`POST /tasks/{id}/tags`, `DELETE /tasks/{id}/tags/urgent`), or send the full updated array with an `If-Match` precondition to avoid lost updates.

</details>

### 5. How should you implement a complex search with many filters? `Mid`

<details>
<summary>Show answer</summary>

Prefer `GET` with query parameters, because it is safe, cacheable and bookmarkable. If the criteria are too large or too structured for a URL, use `POST /tasks/search` (or `POST /searches` that creates a saved search resource) and document that it does not modify data. Do not send a body with `GET`, because intermediaries may drop it and its semantics are undefined.

</details>

---

[&larr; Previous: Resources and Naming](01-resources-and-naming.md) | [Next: Status Codes &rarr;](03-status-codes.md)
