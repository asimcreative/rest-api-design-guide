# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-12-21

### Fixed

- Idempotency Keys chapter: the example left a key "in progress" forever when the operation threw, so every retry got `409`, and it stored `5xx` responses although the text advises against it. It now releases the key in both cases, and the chapter says when releasing is safe.
- Laravel notes: the webhook job now decodes the `whsec_` secret like the Webhooks chapter does.
- Webhooks chapter: the signature example used the `whsec_` secret as plain text, so its signatures did not match the Standard Webhooks libraries the chapter recommends. It now decodes the base64 key as the specification says. A request without the `webhook-signature` header no longer crashes the example; it returns `missing headers`.
- Example OpenAPI document: `GET`, `PATCH` and `DELETE /tasks/{taskId}` now document the `429` rate limit response, like the project task endpoints already did, and `PATCH` documents `400` for a malformed JSON body. Clients generated from the document now know these errors can happen.

## [1.0.0] - 2026-12-16

### Added

- 15 chapters on REST API design: resources and naming, HTTP methods and idempotency, status codes, RFC 9457 problem details, pagination, filtering and sorting, versioning and deprecation, authentication and authorization, rate limiting, caching and conditional requests, idempotency keys, webhooks, file uploads, OpenAPI 3.1 documentation, and Laravel implementation notes.
- An API design review checklist.
- 63 self-check questions with answers in collapsible `<details>` blocks.
- An example OpenAPI 3.1 document (`openapi/openapi.json`) for a small Tasks API.
- Runnable JavaScript examples whose output is verified against Node.js 22.
- `scripts/check.mjs` (`npm test`): validates relative links and heading anchors, `<details>` balance, question numbering and unique titles, runs every `js run` example, and checks the structure of the OpenAPI document.
- Text licensed under CC BY 4.0; code examples, the OpenAPI example and scripts under MIT.
