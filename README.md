# REST API Design Guide: best practices with OpenAPI 3.1 and Laravel examples

REST API Design Guide is a free, open-source guide for backend developers that explains how to design REST APIs that are consistent, secure and pleasant to integrate with, from resource naming and status codes to pagination, versioning, webhooks and OpenAPI 3.1, with implementation notes for Laravel. It is written by [Muhammad Asim Saleem](https://www.asimsaleem.dev).

**Start reading: [Resources and Naming](chapters/01-resources-and-naming.md)** · Jump to the [API design checklist](chapters/16-checklist.md) · Get a local copy: `git clone https://github.com/asimcreative/rest-api-design-guide.git`

[![CI](https://github.com/asimcreative/rest-api-design-guide/actions/workflows/ci.yml/badge.svg)](https://github.com/asimcreative/rest-api-design-guide/actions/workflows/ci.yml)

The 16 chapters cover resource naming, HTTP methods and idempotency, status codes, error responses with RFC 9457 problem details, pagination, filtering, versioning, authentication, rate limiting, caching, idempotency keys, webhooks, file uploads, OpenAPI 3.1 documentation, and implementation notes for Laravel. It ends with a one-page review checklist.

The guide follows current HTTP standards ([RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) for HTTP semantics, [RFC 9111](https://www.rfc-editor.org/rfc/rfc9111) for caching, [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) for problem details) and says clearly when something is still an IETF draft. Each chapter ends with **self-check questions**, with answers hidden in collapsible blocks.

## Features

- **16 chapters** from resource naming to webhooks and file uploads, each with the reason behind every recommendation and concrete HTTP or code examples.
- **Standards-based:** follows RFC 9110, RFC 9111 and RFC 9457, and says clearly when something is still an IETF draft.
- **Self-check questions** at the end of each chapter, with answers in collapsible blocks.
- **Example OpenAPI 3.1 document** for a small Tasks API that applies the guide's conventions.
- **Laravel implementation notes** that map every topic to concrete Laravel code.
- **Runnable examples:** JavaScript examples marked `js run` are executed by `npm test`, which checks their output against the comments.
- **One-page review checklist** for designing and reviewing APIs.

## Contents

| # | Chapter | Self-check | Covers |
| --- | --- | --- | --- |
| 1 | [Resources and Naming](chapters/01-resources-and-naming.md) | 5 | Resources vs RPC, URL conventions, nesting, identifiers, non-CRUD actions, JSON conventions |
| 2 | [HTTP Methods and Idempotency](chapters/02-http-methods-and-idempotency.md) | 5 | Method semantics, safe vs idempotent, `PUT` vs `PATCH`, JSON Merge Patch and JSON Patch, searches |
| 3 | [Status Codes](chapters/03-status-codes.md) | 5 | The codes you need, `400` vs `422`, `401` vs `403`, `403` vs `404`, required headers |
| 4 | [Error Format with Problem Details](chapters/04-error-format-problem-details.md) | 4 | RFC 9457 members, validation errors, problem type catalogues, what not to leak |
| 5 | [Pagination](chapters/05-pagination.md) | 4 | Offset vs cursor (keyset) pagination, opaque cursors, `Link` headers, response formats |
| 6 | [Filtering, Sorting and Sparse Fields](chapters/06-filtering-sorting-and-fields.md) | 4 | Filter and sort conventions, sparse fieldsets and includes, allow-list validation |
| 7 | [Versioning and Deprecation](chapters/07-versioning-and-deprecation.md) | 4 | Breaking changes, versioning strategies, `Deprecation` and `Sunset` headers, retiring versions |
| 8 | [Authentication and Authorization](chapters/08-authentication-and-authorization.md) | 4 | API keys, opaque tokens vs JWTs, OAuth 2.0 flows and RFC 9700, scopes, object-level authorization |
| 9 | [Rate Limiting](chapters/09-rate-limiting.md) | 4 | Algorithms, `429` and `Retry-After`, rate limit headers, client backoff |
| 10 | [Caching and Conditional Requests](chapters/10-caching-and-conditional-requests.md) | 4 | `Cache-Control`, `ETag`, `304 Not Modified`, `If-Match`, `412` and `428` |
| 11 | [Idempotency Keys](chapters/11-idempotency-keys.md) | 4 | The `Idempotency-Key` pattern, fingerprints, replays, concurrency and expiry |
| 12 | [Webhooks](chapters/12-webhooks.md) | 4 | Event design, HMAC signatures and replay protection, retries, ordering, consumer duties |
| 13 | [File Uploads](chapters/13-file-uploads.md) | 4 | Multipart, pre-signed direct uploads, resumable uploads, validation and safe serving |
| 14 | [Documentation with OpenAPI](chapters/14-openapi-documentation.md) | 4 | Document structure, what changed in 3.1, design-first vs code-first, keeping docs in sync |
| 15 | [Laravel Implementation Notes](chapters/15-laravel-implementation-notes.md) | 4 | Routes, resources, problem details, validation, pagination, rate limiting, ETags, idempotency, Sanctum, webhooks, uploads |
| 16 | [API Design Checklist](chapters/16-checklist.md) | - | A review checklist covering every chapter |

The example **OpenAPI 3.1 document**, [`openapi/openapi.json`](openapi/openapi.json), describes a small Tasks API that applies the guide's conventions: cursor pagination, filtering and sorting, problem details, ETags and `If-Match`, idempotency keys, bearer authentication, rate limit responses and a signed webhook.

## How to use this guide

- **Designing a new API:** read chapters 1 to 6 before writing any code, then use the checklist in chapter 16 to review your design.
- **Reviewing pull requests:** link to the relevant section instead of re-explaining conventions; the checklist works well as a review template.
- **Preparing for interviews:** the self-check questions at the end of each chapter cover what API design interviews ask about, from status codes to idempotency and webhooks.
- **Laravel developers:** chapter 15 maps every topic to concrete Laravel code.

## FAQ

### Is the REST API Design Guide free?

Yes. The text is licensed under CC BY 4.0, and the code examples, the OpenAPI example and the scripts under MIT, so you can use and adapt them, including commercially, with credit.

### Should a REST API return 400 or 422 for validation errors?

A practical, widely used split is `400` when the request cannot be parsed or is structurally wrong, and `422` when it parses fine but fails validation or business rules. Use it consistently and return details in a problem details body; see [Status Codes](chapters/03-status-codes.md).

### When should I use PUT instead of PATCH?

Use `PUT` when the client has the full representation and wants to replace the resource. Use `PATCH` to change some fields without sending everything; see [HTTP Methods and Idempotency](chapters/02-http-methods-and-idempotency.md).

### Should I use offset or cursor pagination?

Offset pagination suits admin tables with page numbers and small or rarely changing data. Cursor (keyset) pagination suits feeds, large or fast-changing tables and data exports, because pages stay stable when rows are added; see [Pagination](chapters/05-pagination.md).

### How should I version a REST API?

URL path versioning with major versions only (`/v1`, `/v2`) is the most common choice and a sensible default, and the guide shows how to evolve an API without a new version for as long as possible; see [Versioning and Deprecation](chapters/07-versioning-and-deprecation.md).

### Do I need Laravel to use this guide?

No. The principles in chapters 1 to 14 and the checklist apply to any language or framework; [chapter 15](chapters/15-laravel-implementation-notes.md) maps each topic to Laravel code.

## Runnable examples and checks

Many chapters include small JavaScript examples (cursor encoding, ETag comparison, token buckets, idempotency stores, webhook signatures, upload validation). Examples marked `js run` are **executed by the test suite**, which checks that their output matches the comments.

```bash
npm test
```

`scripts/check.mjs` (Node 22+, no dependencies):

1. Verifies that every relative Markdown link resolves, including `#anchors` to headings.
2. Verifies that every `<details>` has a matching `</details>` and a `<summary>`, and that each self-check question has exactly one answer.
3. Verifies that question numbering has no gaps and that no question title appears twice.
4. Runs every `js run` code block with Node and compares the real output with the expected output written in comments (`// → value`, or an `// Output:` block).
5. Parses `openapi/openapi.json` and checks its structure as an OpenAPI 3.1 document: version, required `info` fields, responses and status code keys, unique `operationId`s, path parameters matching path templates, resolvable `$ref`s, defined security schemes and existing `required` properties.

For a full validation against the official OpenAPI schema and style rules, also run a dedicated linter, for example `npx @redocly/cli lint openapi/openapi.json`.

## Contributing

Corrections, clarifications and new sections are welcome.

- **Found a mistake?** Open an issue or a pull request, ideally with a link to the RFC, specification or documentation that supports the change.
- **Keep it practical:** every recommendation should come with the reason behind it and, where it helps, a concrete HTTP or code example.
- **Mark drafts as drafts:** if a header or mechanism is not yet a published RFC, say so.
- **Self-check questions** follow the existing format (a numbered `###` heading with a level tag, and the answer in a `<details>` block). Make JavaScript examples runnable (`js run`) and self-contained when possible.
- If you change `openapi/openapi.json`, keep it valid OpenAPI 3.1.
- Run `npm test` before opening a pull request.

## License

The guide's text is licensed under [Creative Commons Attribution 4.0 International (CC BY 4.0)](LICENSE): you may share and adapt it, including commercially, as long as you give appropriate credit. The code examples, the OpenAPI example and the scripts in this repository are licensed under the [MIT License](LICENSE-CODE), so you can use them freely in your own projects.

Copyright © 2026 Muhammad Asim Saleem.

Written by [Muhammad Asim Saleem](https://www.asimsaleem.dev), a senior full-stack developer. More open-source work on [GitHub](https://github.com/asimcreative).
