# 7. Versioning and Deprecation

What counts as a breaking change, how to evolve an API without versions for as long as possible, the main versioning strategies, and how to deprecate and retire endpoints with the `Deprecation` and `Sunset` headers.

[Back to contents](../README.md#contents)

---

## Breaking vs non-breaking changes

**Usually non-breaking** (safe to ship within a version):

- adding a new endpoint, a new optional request field or query parameter;
- adding a field to a response;
- adding a new value to an enum, **if** you documented that clients must handle unknown values;
- making a required request field optional.

**Breaking** (requires a new version or a migration period):

- removing or renaming a field, endpoint or parameter;
- changing a field's type or format (`"amount": "10.00"` to `"amount": 1000`);
- making an optional request field required, or adding new validation that rejects previously valid input;
- changing the meaning of a field or the default sort order, or changing authentication requirements;
- changing status codes or error types that clients branch on.

Write down your compatibility promise, including the **tolerant reader** rule for clients: ignore unknown fields, handle unknown enum values, follow `next` links instead of building URLs.

## Avoid versions as long as you can

Every live version is code you maintain, test and secure. Prefer **additive evolution**: add `full_name` next to `name`, mark the old field deprecated in the docs and the OpenAPI spec (`deprecated: true`), and remove it only after clients have moved. Many changes never need a new version if the API was designed with evolution in mind.

## Versioning strategies

| Strategy | Example | Pros | Cons |
| --- | --- | --- | --- |
| **URL path** | `GET /v1/tasks` | Obvious, easy to route, cache and test in a browser | Version is part of every URL; tempts teams to version everything at once |
| **Custom header** | `Api-Version: 2` | Clean URLs | Invisible in links and logs unless you log it; easy to forget |
| **Media type** | `Accept: application/vnd.example.v2+json` | Fine-grained, fits HTTP content negotiation | More complex for clients and tooling |
| **Date-based, per account** | `Api-Version: 2026-06-01` with each account pinned to the version it started with | Small, frequent changes without big-bang releases | Requires a translation layer between versions on the server |

**URL path versioning with major versions only** (`/v1`, `/v2`) is the most common choice and a sensible default. Whatever you choose:

- version the **whole API**, not individual endpoints (`/v1/tasks` and `/v2/users` side by side confuse everyone);
- only bump the major version for breaking changes;
- keep the previous version running for a documented period.

## Deprecating and retiring

When an endpoint or version is going away, tell clients **in the API itself**, not only in a blog post:

- **`Deprecation`** ([RFC 9745](https://www.rfc-editor.org/rfc/rfc9745)): the date when the resource is or was deprecated, as a structured-field date (`@` followed by a Unix timestamp).
- **`Sunset`** ([RFC 8594](https://www.rfc-editor.org/rfc/rfc8594)): the HTTP date after which the resource is expected to become unavailable.
- **`Link`** with `rel="deprecation"` pointing to migration documentation (and `rel="sunset"` for the sunset policy).

```http
HTTP/1.1 200 OK
Deprecation: @1781395200
Sunset: Wed, 30 Jun 2027 23:59:59 GMT
Link: <https://api.example.com/docs/migrate-to-v2>; rel="deprecation"; type="text/html"
```

Generating the header values:

```js run
const deprecatedAt = new Date('2026-06-14T00:00:00Z');
const sunsetAt = new Date('2027-06-30T23:59:59Z');

const headers = {
  Deprecation: `@${Math.floor(deprecatedAt.getTime() / 1000)}`,
  Sunset: sunsetAt.toUTCString(),
};

console.log(headers.Deprecation); // → @1781395200
console.log(headers.Sunset);      // → Wed, 30 Jun 2027 23:59:59 GMT
```

A retirement plan that works in practice:

1. Announce the deprecation with a date, a migration guide and the headers above.
2. **Measure usage** per client (log the version and the API key or client ID) and contact the remaining users directly.
3. Optionally run short "brownouts" (temporarily failing deprecated calls) before the final date, so forgotten integrations surface.
4. After the sunset date, return **`410 Gone`** with a problem details body that links to the migration guide, rather than `404`.

---

## Check yourself

### 1. Is adding a new field to a JSON response a breaking change? `Junior`

<details>
<summary>Show answer</summary>

Normally no, provided clients follow the tolerant reader rule and ignore unknown fields. It can break clients that validate responses with strict schemas that reject additional properties, which is why your compatibility policy should state explicitly that new fields may appear at any time.

</details>

### 2. Why is adding a new enum value potentially breaking? `Mid`

<details>
<summary>Show answer</summary>

Clients often write exhaustive `switch` statements or generate strict enum types from your OpenAPI spec. A new value (for example, `status: "blocked"`) can crash those clients or fall into the wrong branch. Document from the start that enums may grow and clients must handle unknown values, and announce new values before shipping them.

</details>

### 3. What do the `Deprecation` and `Sunset` headers communicate? `Mid`

<details>
<summary>Show answer</summary>

`Deprecation` (RFC 9745) says that the resource is deprecated and since when (a date such as `@1781395200`); the resource still works. `Sunset` (RFC 8594) says when the resource is expected to stop working (an HTTP date). Together with a `Link` to migration documentation, they let client developers and tooling detect upcoming removals automatically.

</details>

### 4. What should a retired API version return? `Mid`

<details>
<summary>Show answer</summary>

`410 Gone`, which tells clients the resource existed and was intentionally removed, with a problem details body explaining that the version was retired and linking to the migration guide. `404` would suggest a wrong URL, and silently redirecting to the new version could produce incorrect behaviour because the contract changed.

</details>

---

[&larr; Previous: Filtering, Sorting and Sparse Fields](06-filtering-sorting-and-fields.md) | [Next: Authentication and Authorization &rarr;](08-authentication-and-authorization.md)
