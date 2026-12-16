# 4. Error Format with Problem Details

A consistent, machine-readable error format using **Problem Details for HTTP APIs** ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)), which obsoletes RFC 7807. Includes validation errors, extension members, and what never to put in an error response.

[Back to contents](../README.md#contents)

---

## Why a standard error format

Clients need to answer three questions about every error: **what kind of problem is this** (to branch in code), **what should I show the user**, and **what exactly went wrong this time** (for debugging and support). If every endpoint invents its own shape (`{ "error": "..." }` here, `{ "message": "...", "code": 12 }` there), every client has to special-case every endpoint.

RFC 9457 defines a small JSON (and XML) format, served with the media type **`application/problem+json`**.

```http
HTTP/1.1 403 Forbidden
Content-Type: application/problem+json
Content-Language: en

{
  "type": "https://api.example.com/problems/insufficient-credit",
  "title": "You do not have enough credit.",
  "status": 403,
  "detail": "Your current balance is 30, but this export costs 50.",
  "instance": "/exports/exp_77",
  "balance": 30,
  "cost": 50
}
```

## The standard members

| Member | Meaning |
| --- | --- |
| `type` | A URI reference that **identifies the problem type**. Clients branch on this. When it is a dereferenceable URL, it should lead to human-readable documentation. Defaults to `"about:blank"` when omitted |
| `title` | A short, human-readable summary of the problem **type**. It should not change between occurrences, except for localization |
| `status` | The HTTP status code, repeated for convenience (for example, when the body is logged without headers). It is advisory: it must match the actual response status |
| `detail` | A human-readable explanation specific to **this occurrence**. Aimed at helping the client fix the problem, not at debugging your server |
| `instance` | A URI reference identifying **this specific occurrence** (for example, a request or error ID that support can look up) |

Any other member is an **extension member** specific to that problem type: `balance` and `cost` above, or an `errors` array for validation problems. Clients must ignore extensions they do not recognize.

When a problem has no more specific meaning than its status code, use `"type": "about:blank"` (or omit `type`), and set `title` to the standard status phrase, such as `"Not Found"`.

## Validation errors

RFC 9457 does not mandate a format for multiple field errors, but its own example uses an `errors` array with JSON Pointers ([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901)) to the invalid fields. A shape like this works well for forms:

```js run
function validationProblem(errors, instance) {
  return {
    type: 'https://api.example.com/problems/validation-error',
    title: 'Your request is not valid.',
    status: 422,
    detail: `${errors.length} field(s) failed validation.`,
    instance,
    errors: errors.map(({ field, message }) => ({ pointer: `#/${field.replaceAll('.', '/')}`, detail: message })),
  };
}

function validateTask(body) {
  const errors = [];
  if (typeof body.title !== 'string' || body.title.trim() === '') {
    errors.push({ field: 'title', message: 'Title is required.' });
  }
  if (body.estimate && !Number.isInteger(body.estimate.amount)) {
    errors.push({ field: 'estimate.amount', message: 'Amount must be an integer in minor units.' });
  }
  return errors;
}

const errors = validateTask({ title: ' ', estimate: { amount: 12.5, currency: 'PKR' } });
const problem = validationProblem(errors, '/requests/req_9f2c');

console.log(problem.status, problem.errors.length); // → 422 2
console.log(JSON.stringify(problem.errors[1]));     // → {"pointer":"#/estimate/amount","detail":"Amount must be an integer in minor units."}
```

The resulting response:

```http
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{
  "type": "https://api.example.com/problems/validation-error",
  "title": "Your request is not valid.",
  "status": 422,
  "detail": "2 field(s) failed validation.",
  "instance": "/requests/req_9f2c",
  "errors": [
    { "pointer": "#/title", "detail": "Title is required." },
    { "pointer": "#/estimate/amount", "detail": "Amount must be an integer in minor units." }
  ]
}
```

## Designing your problem types

- **Define a small catalogue** of problem types and document each one at its `type` URL: `validation-error`, `insufficient-credit`, `resource-conflict`, `rate-limited`, `idempotency-key-reused`. Clients branch on `type`, so treat type URIs as part of your public contract and never change them.
- **Keep `title` stable** and put occurrence-specific information in `detail` and extension members. Clients should not parse `detail` text.
- **Use the right status code too.** Problem details complement status codes; they do not replace them.
- **Return problem details for every error**, including `404`, `405`, `429` and `500`, so clients need a single error parser. Frameworks usually let you customize their default error rendering (see [Laravel Implementation Notes](15-laravel-implementation-notes.md)).
- **Respect content negotiation**: send `application/problem+json` to clients that accept JSON. An HTML error page from a proxy or the framework's debug screen breaks clients.

## What never to put in an error response

- Stack traces, SQL queries, file paths, framework versions or internal hostnames. Log them on the server, keyed by a request ID, and return the ID in `instance` or a `request_id` extension.
- Information that helps attackers: "user not found" vs "wrong password" on login (use one message for both), or details about other tenants' data.
- Secrets echoed back from the request (tokens, passwords, card numbers).

---

## Check yourself

### 1. Which media type identifies a problem details response, and which members does RFC 9457 define? `Junior`

<details>
<summary>Show answer</summary>

`application/problem+json` (or `application/problem+xml`). The standard members are `type` (a URI identifying the problem type, default `about:blank`), `title` (short summary of the type), `status` (the HTTP status code), `detail` (explanation of this occurrence) and `instance` (a URI identifying this occurrence). Any other members are extensions defined by the problem type.

</details>

### 2. Should clients use `title`, `detail` or `type` to decide how to handle an error? `Mid`

<details>
<summary>Show answer</summary>

`type`. It is the stable identifier of the problem type, designed for machines. `title` is a human-readable label that may be localized, and `detail` is occurrence-specific text meant for people. Parsing either of those in code breaks as soon as the wording or language changes.

</details>

### 3. How would you include field-level validation errors in a problem details response? `Mid`

<details>
<summary>Show answer</summary>

Use an extension member such as `errors`: an array where each entry points to the offending field (a JSON Pointer like `#/estimate/amount`, or a field name) and carries a human-readable `detail`. Combine it with a dedicated `type` such as `https://api.example.com/problems/validation-error` and status `422` (or `400`). Document the shape so clients can map errors to form fields.

</details>

### 4. A `500` error happens in production. What should the response body contain? `Mid`

<details>
<summary>Show answer</summary>

A generic problem details body: `"type": "about:blank"` (or a documented `internal-error` type), `"title": "Internal Server Error"`, `"status": 500`, and a request or error ID (in `instance` or an extension) that matches your server logs. No stack trace, query, exception message or internal path; those go to your logs and error tracker.

</details>

---

[&larr; Previous: Status Codes](03-status-codes.md) | [Next: Pagination &rarr;](05-pagination.md)
