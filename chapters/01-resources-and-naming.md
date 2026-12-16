# 1. Resources and Naming

How to model an API as resources, name URLs consistently, decide how deep to nest, choose identifiers, represent actions that do not fit CRUD, and keep JSON payloads predictable.

[Back to contents](../README.md#contents)

---

## Think in resources, not functions

A REST API exposes **resources** (things your clients care about: projects, tasks, invoices, users) and lets clients manipulate them through a small, uniform set of HTTP methods. The URL identifies the resource; the method says what to do with it.

| Avoid (RPC style in URLs) | Prefer (resources) |
| --- | --- |
| `GET /getProjects` | `GET /projects` |
| `POST /createTask` | `POST /projects/{projectId}/tasks` |
| `POST /updateTask?id=42` | `PATCH /tasks/42` |
| `GET /deleteTask/42` | `DELETE /tasks/42` |

A resource is not the same as a database table. A resource can combine several tables (an order with its line items), and one table can back several resources (`/users/{id}` and `/me`). Design from the client's point of view.

## URL naming conventions

- **Plural nouns for collections**: `/projects`, `/projects/{projectId}`. Plural everywhere avoids guessing between `/project/1` and `/projects`.
- **Lowercase, with hyphens** for multi-word segments: `/billing-accounts`, not `/billingAccounts` or `/billing_accounts`. URLs are case-sensitive after the host, and hyphens read well.
- **No verbs, no file extensions**: content negotiation (`Accept: application/json`) replaces `.json`.
- **No trailing slash** (pick one form, redirect or reject the other consistently).
- **Query parameters for filtering, sorting and pagination**, not for identifying the resource: `/tasks?status=open&sort=-due_date`.

```http
GET /projects/8f14e45f/tasks?status=open&sort=-created_at HTTP/1.1
Host: api.example.com
Accept: application/json
```

## How deep to nest

Nest **one level** to express ownership when the child only makes sense inside the parent, and give children their own top-level URL for direct access:

```http
GET    /projects/{projectId}/tasks      # list tasks of a project
POST   /projects/{projectId}/tasks      # create a task in a project
GET    /tasks/{taskId}                  # read, update, delete a task directly
PATCH  /tasks/{taskId}
DELETE /tasks/{taskId}
```

Avoid deep chains such as `/organizations/{o}/projects/{p}/tasks/{t}/comments/{c}`: they force clients to know every ancestor ID, make URLs brittle when an item moves, and duplicate authorization logic at each level. This "shallow nesting" style is also what Laravel's `->shallow()` resource routes produce (see [Laravel Implementation Notes](15-laravel-implementation-notes.md)).

## Identifiers

- Treat IDs as **opaque strings** in the API, even if they are numbers in your database. Clients must not do arithmetic on them, and JSON numbers above 2^53 lose precision in JavaScript.
- **Sequential integers** are compact and index-friendly but leak business information (how many orders you have) and make enumeration attacks easy if authorization is weak.
- **UUIDs** (version 7 is time-ordered, which keeps database indexes efficient) or **ULIDs** are hard to guess and can be created by clients for offline use.
- Prefixed IDs (`task_01J9...`, `inv_...`) make logs and support tickets easier to read.

Unguessable IDs are not access control. Every request must still check that the caller may access that resource.

## Actions that do not fit CRUD

Some operations are not naturally "create, read, update, delete": cancelling an order, publishing an article, archiving a project. Options, from most to least RESTful:

1. **Update a field**: `PATCH /articles/42` with `{ "status": "published" }`. Good when the action is just a state change with simple rules.
2. **Create a sub-resource that represents the action**: `POST /orders/42/cancellation` returns `201` with the cancellation record (who, when, why). Good when the action has its own data and history.
3. **A pragmatic action endpoint**: `POST /orders/42/cancel`. Widely used and easy to understand. Keep it `POST`, keep the verb at the end of a resource path, and document it.

Avoid hiding many operations behind one endpoint (`POST /orders/42` with `{ "action": "cancel" }`), which is hard to document, authorize and monitor.

## JSON payload conventions

Pick conventions once and apply them everywhere:

- **One naming style for fields**: `snake_case` or `camelCase`. Mixing them is worse than either choice.
- **Dates and times as RFC 3339 strings in UTC**: `"2026-12-16T09:30:00Z"`. Dates without time as `"2026-12-16"`.
- **Money as an integer amount in the smallest currency unit plus a currency code**: `{ "amount": 149900, "currency": "PKR" }`, never as a floating-point number.
- **Enums as lowercase strings**: `"status": "in_progress"`, and document that new values may be added.
- **Consistent `null` semantics**: decide whether absent fields are omitted or sent as `null`, and document it.
- **Return the created or updated resource** from `POST`, `PUT` and `PATCH`, so clients do not need an extra `GET`.

```json
{
  "id": "task_01JF3ZK8Q2",
  "project_id": "proj_8f14e45f",
  "title": "Write the API guide",
  "status": "in_progress",
  "due_on": "2026-12-20",
  "estimate": { "amount": 150000, "currency": "PKR" },
  "created_at": "2026-12-16T09:30:00Z",
  "updated_at": "2026-12-16T10:05:12Z"
}
```

Whether to wrap single resources in an envelope (`{ "data": { ... } }`) is a style choice. An envelope leaves room for metadata and is the default in Laravel API resources; the important part is to be consistent across endpoints.

---

## Check yourself

### 1. Why is `POST /createTask` considered poor REST design, and what would you use instead? `Junior`

<details>
<summary>Show answer</summary>

It puts the operation (a verb) in the URL, so every new operation needs a new endpoint name, and HTTP semantics (caching, idempotency, generic tooling) no longer describe what the endpoint does. In REST, the URL names the resource and the method expresses the operation: `POST /projects/{projectId}/tasks` (or `POST /tasks` with `project_id` in the body) creates a task.

</details>

### 2. When should you nest a resource under another, and how deep? `Mid`

<details>
<summary>Show answer</summary>

Nest when the child is scoped by the parent for **collection operations**, such as listing or creating tasks in a project: `/projects/{projectId}/tasks`. Keep it to one level, and expose individual children at their own top-level URL (`/tasks/{taskId}`) for reading, updating and deleting. Deep nesting forces clients to carry every ancestor ID and breaks URLs when items move between parents.

</details>

### 3. Do UUIDs remove the need for authorization checks on `GET /invoices/{id}`? `Mid`

<details>
<summary>Show answer</summary>

No. Unguessable IDs reduce the risk of enumeration, but IDs leak through logs, browser history, shared links, referrer headers and support screenshots. Every request must check that the authenticated caller is allowed to access that specific resource; missing object-level checks (often called IDOR or BOLA) are one of the most common API vulnerabilities.

</details>

### 4. How would you model "cancel an order" in a REST API? `Mid`

<details>
<summary>Show answer</summary>

It depends on how much the action carries. If it is a simple state change, `PATCH /orders/{id}` with `{ "status": "cancelled" }` works, with the server enforcing allowed transitions. If the cancellation has its own data (reason, refund, who cancelled), model it as a sub-resource: `POST /orders/{id}/cancellation`. A pragmatic `POST /orders/{id}/cancel` is also acceptable if it is documented and consistent. In all cases, use `POST` or `PATCH`, never `GET`, because it changes state.

</details>

### 5. How should an API represent money and timestamps in JSON? `Junior`

<details>
<summary>Show answer</summary>

Money as an **integer in the smallest currency unit with a currency code** (`{ "amount": 149900, "currency": "PKR" }`), because floating-point numbers cannot represent most decimal fractions exactly. Timestamps as **RFC 3339 strings in UTC** (`"2026-12-16T09:30:00Z"`), which are unambiguous, sortable as strings and supported by every language.

</details>

---

[Back to contents](../README.md#contents) | [Next: HTTP Methods and Idempotency &rarr;](02-http-methods-and-idempotency.md)
