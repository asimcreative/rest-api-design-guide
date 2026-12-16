# 16. API Design Checklist

A review checklist that condenses this guide. Use it when designing a new API, reviewing a pull request that adds endpoints, or auditing an existing API. Each section links to the chapter with the details.

[Back to contents](../README.md#contents)

---

## Resources and naming

See [Resources and Naming](01-resources-and-naming.md).

- [ ] URLs name resources with plural nouns (`/projects`, `/tasks/{taskId}`); no verbs, no file extensions.
- [ ] Path segments are lowercase with hyphens; one style is used everywhere.
- [ ] Nesting is at most one level deep, and child resources are addressable at their own URL.
- [ ] IDs are strings in the API and do not leak business information or invite enumeration.
- [ ] Non-CRUD actions are modelled as state changes, sub-resources or clearly documented `POST` action endpoints.
- [ ] JSON uses one field naming style, RFC 3339 timestamps in UTC, and integer minor units plus currency for money.
- [ ] `null` vs omitted fields and enum evolution are documented.

## HTTP methods and status codes

See [HTTP Methods and Idempotency](02-http-methods-and-idempotency.md) and [Status Codes](03-status-codes.md).

- [ ] `GET` never changes state and has no request body.
- [ ] `PUT` replaces, `PATCH` partially updates with a documented format (JSON Merge Patch or JSON Patch).
- [ ] `POST` that creates returns `201` with a `Location` header and the created resource.
- [ ] Asynchronous work returns `202` with a way to track progress.
- [ ] `DELETE` returns `204` (or `200` with a body), and repeated deletes are handled consistently.
- [ ] `401` (with `WWW-Authenticate`) and `403` are used correctly; `404` hides resources the caller must not know about.
- [ ] Validation errors use `422` (or `400`) consistently; `405` responses include `Allow`.
- [ ] Errors are never returned with a `2xx` status.

## Errors

See [Error Format with Problem Details](04-error-format-problem-details.md).

- [ ] Every error response, including `404`, `429` and `500`, uses `application/problem+json`.
- [ ] Each problem type has a stable, documented `type` URI; clients never need to parse `detail`.
- [ ] Validation problems list every invalid field with a pointer and a message.
- [ ] No stack traces, SQL, internal paths or secrets in responses; a request ID links the response to server logs.

## Collections

See [Pagination](05-pagination.md) and [Filtering, Sorting and Sparse Fields](06-filtering-sorting-and-fields.md).

- [ ] Every list endpoint is paginated, with a default and a maximum page size.
- [ ] Large or fast-changing collections use cursor pagination with opaque cursors and a unique tie-breaker in the sort.
- [ ] Responses include `next` links (and `has_more`); total counts are optional on large tables.
- [ ] Filters, sort fields, sparse fields and includes are validated against allow-lists; unknown parameters are rejected or documented as ignored.
- [ ] Filtered and sorted columns are indexed for the combinations clients use.

## Evolution

See [Versioning and Deprecation](07-versioning-and-deprecation.md).

- [ ] There is a written compatibility policy, including the tolerant reader rules for clients.
- [ ] Breaking changes go into a new major version; additive changes do not.
- [ ] Deprecated endpoints send `Deprecation`, `Sunset` and a `Link` to migration docs; usage is measured before removal.
- [ ] Retired endpoints return `410 Gone` with a problem details body.

## Security

See [Authentication and Authorization](08-authentication-and-authorization.md).

- [ ] HTTPS only; credentials only in the `Authorization` header, never in URLs.
- [ ] API keys are random, prefixed, stored hashed, scoped and rotatable.
- [ ] OAuth flows follow current best practice: authorization code with PKCE for apps with users, client credentials for services; no implicit or password grants.
- [ ] Tokens are short-lived (or revocable), and JWTs are validated strictly (algorithm, `exp`, `iss`, `aud`).
- [ ] Every endpoint that takes an ID checks object-level authorization, and tests try other users' IDs.
- [ ] Request bodies are validated, and only validated fields reach the database (no mass assignment).

## Traffic and performance

See [Rate Limiting](09-rate-limiting.md) and [Caching and Conditional Requests](10-caching-and-conditional-requests.md).

- [ ] Rate limits exist per client, with stricter limits on login, password reset and expensive endpoints.
- [ ] Excess requests get `429` with `Retry-After`; limits are communicated with documented headers.
- [ ] Counters live in a shared store; behaviour when the store is down is decided.
- [ ] Every response has a deliberate `Cache-Control` (`no-store` for sensitive data, `private` for user data).
- [ ] Cacheable resources return `ETag` or `Last-Modified` and support `304` responses.
- [ ] Updates support `If-Match` and return `412` on stale versions (and `428` if preconditions are required).

## Reliability

See [Idempotency Keys](11-idempotency-keys.md) and [Webhooks](12-webhooks.md).

- [ ] Non-idempotent operations with real-world effects (payments, orders, messages) accept an `Idempotency-Key`.
- [ ] Keys are scoped per client, claimed atomically, fingerprinted, replayed and expired as documented.
- [ ] Webhook events have unique IDs, types and timestamps, and are documented like the rest of the API.
- [ ] Webhook deliveries are signed (HMAC with timestamp), sent from a queue, retried with backoff, and logged.
- [ ] The docs state that webhooks are delivered at least once and possibly out of order.
- [ ] Webhook URLs are restricted to HTTPS and public addresses (SSRF protection).

## Files

See [File Uploads](13-file-uploads.md).

- [ ] Size limits are enforced at every layer (`413`), and types are allow-listed and verified from content (`415`).
- [ ] Stored file names are chosen by the server; files live outside the web root or in object storage.
- [ ] Large files use pre-signed direct uploads or a resumable protocol.
- [ ] User files are served from a separate domain with `nosniff`, correct content types, and `attachment` where needed.

## Documentation and operations

See [Documentation with OpenAPI](14-openapi-documentation.md) and [Laravel Implementation Notes](15-laravel-implementation-notes.md).

- [ ] An OpenAPI 3.1 document describes every endpoint, including errors, headers, examples and webhooks.
- [ ] The document is validated and linted in CI, checked for breaking changes, and covered by contract tests.
- [ ] Documentation explains behaviour types cannot express: pagination, idempotency, rate limits, retries.
- [ ] Every request has a request ID in logs and responses; metrics cover latency, error rates and rate-limit hits per client.
- [ ] Feature tests cover unhappy paths: missing auth, wrong scopes, other users' IDs, invalid input, stale versions, reused keys.

---

[&larr; Previous: Laravel Implementation Notes](15-laravel-implementation-notes.md) | [Back to contents](../README.md#contents)
