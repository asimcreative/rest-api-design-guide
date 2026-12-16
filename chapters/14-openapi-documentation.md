# 14. Documentation with OpenAPI

Describing your API with **OpenAPI 3.1**: the structure of a document, what changed from 3.0, design-first vs code-first, reusable components, and keeping the description in sync with the implementation. A complete example lives in [`openapi/openapi.json`](../openapi/openapi.json) and is validated by `npm test`.

[Back to contents](../README.md#contents)

---

## Why OpenAPI

An OpenAPI document is a machine-readable contract for an HTTP API. From one file you can:

- render interactive reference documentation (Redoc, Swagger UI, Scalar and others);
- generate client SDKs and server stubs;
- validate requests and responses in tests or at runtime;
- run mock servers so front-end and mobile teams can start before the backend is done;
- lint the design against your style guide and detect breaking changes between versions in CI.

Documentation that is built from or checked against the contract stays accurate; a hand-written wiki page does not.

## The structure of a document

The example in this repository describes a small Tasks API that applies the conventions from this guide. Its top level looks like this (trimmed):

```json
{
  "openapi": "3.1.0",
  "info": { "title": "Tasks API", "version": "1.0.0", "license": { "name": "MIT", "identifier": "MIT" } },
  "servers": [{ "url": "https://api.example.com/v1" }],
  "security": [{ "bearerAuth": [] }],
  "paths": {
    "/projects/{projectId}/tasks": { "get": { "...": "..." }, "post": { "...": "..." } },
    "/tasks/{taskId}": { "get": { "...": "..." }, "patch": { "...": "..." }, "delete": { "...": "..." } }
  },
  "webhooks": { "taskCompleted": { "post": { "...": "..." } } },
  "components": {
    "securitySchemes": { "bearerAuth": { "type": "http", "scheme": "bearer" } },
    "parameters": { "...": "..." },
    "headers": { "...": "..." },
    "schemas": { "...": "..." },
    "responses": { "...": "..." }
  }
}
```

- **`info`** describes the API; `version` is the version of the **document**, not necessarily the URL version.
- **`servers`** lists base URLs.
- **`paths`** maps URL templates to operations (`get`, `post`, ...). Each operation has an `operationId` (used for SDK method names), parameters, an optional `requestBody` and `responses` keyed by status code.
- **`webhooks`** (new in 3.1) describes requests **your API sends** to subscribers.
- **`components`** holds reusable pieces referenced with `$ref`, which keeps the document consistent: one `Problem` schema, one `NotFound` response, one `Cursor` parameter.

An operation from the example, showing how components are reused:

```json
"patch": {
  "operationId": "updateTask",
  "summary": "Update a task",
  "parameters": [{ "$ref": "#/components/parameters/IfMatch" }],
  "requestBody": {
    "required": true,
    "content": {
      "application/merge-patch+json": { "schema": { "$ref": "#/components/schemas/TaskUpdate" } }
    }
  },
  "responses": {
    "200": { "description": "The updated task.", "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Task" } } } },
    "412": { "$ref": "#/components/responses/PreconditionFailed" },
    "422": { "$ref": "#/components/responses/ValidationFailed" },
    "428": { "$ref": "#/components/responses/PreconditionRequired" }
  }
}
```

Document **error responses** too (with `application/problem+json`), plus important **headers** such as `ETag`, `Location`, `Retry-After` and `WWW-Authenticate`. Clients need them as much as the success body.

## What changed in OpenAPI 3.1

- **Full alignment with JSON Schema 2020-12.** Schemas are standard JSON Schema, so you can use `const`, `if`/`then`, `prefixItems`, `$defs`, and share schemas with other JSON Schema tools.
- **`nullable` is gone.** Use a type array instead: `"type": ["string", "null"]`.
- **`example` in schemas is deprecated** in favour of the JSON Schema `examples` array.
- **`exclusiveMinimum` and `exclusiveMaximum`** are numbers, not booleans.
- **Top-level `webhooks`**, and `paths` became optional (a document can describe only webhooks or only components).
- **`info.summary`** and **`license.identifier`** (an SPDX expression) were added.
- `$ref` can have sibling `summary` and `description` fields.

Converting a 3.0-style nullable schema:

```js run
function convertNullable(schema) {
  if (Array.isArray(schema)) return schema.map(convertNullable);
  if (!schema || typeof schema !== 'object') return schema;

  const { nullable, example, ...rest } = schema;
  const result = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, convertNullable(value)]));
  if (nullable === true && typeof result.type === 'string') result.type = [result.type, 'null'];
  if (example !== undefined && result.examples === undefined) result.examples = [example];
  return result;
}

const openApi30 = {
  type: 'object',
  properties: {
    due_on: { type: 'string', format: 'date', nullable: true, example: '2026-12-20' },
    title: { type: 'string' },
  },
};

console.log(JSON.stringify(convertNullable(openApi30).properties.due_on));
// → {"type":["string","null"],"format":"date","examples":["2026-12-20"]}
```

(A real migration has more cases, such as `nullable` combined with `$ref` or `enum`; use a maintained converter for whole documents.)

## Design-first or code-first

- **Design-first**: write or edit the OpenAPI document first, review it like code (it is the API's interface), generate mocks, then implement. Encourages consistent, client-focused design and lets teams work in parallel.
- **Code-first**: generate the document from annotations, types or route definitions in the code (for example, from Laravel with packages such as Scramble or Scribe). Less duplication, but the API design tends to follow the implementation, and descriptions produced this way often lack examples and error responses unless you add them.

Either way, the important part is that the document is **verified in CI**: validate it, lint it against your style rules, check for breaking changes against the previous release, and test that the implementation matches it (contract tests that validate real responses against the schemas).

## Writing good descriptions

- Give every operation a `summary` and a stable `operationId`, and every schema property a meaningful name and, where helpful, a `description` and `examples`.
- Explain behaviour that types cannot express: pagination rules, which fields are writable, rate limits, idempotency requirements, enum evolution, webhook retry and ordering guarantees.
- Mark fields set by the server `readOnly: true` and deprecated fields or operations `deprecated: true`.
- Keep **one source of truth**: commit the document to the repository with the code, and publish documentation from it.

## The example document in this repository

[`openapi/openapi.json`](../openapi/openapi.json) is written in JSON, which is also valid YAML 1.2, so any OpenAPI tool accepts it. `npm test` parses it and checks its structure: the 3.1 version string, required `info` fields, that every operation has responses with valid status code keys, unique `operationId`s, that path template variables match declared path parameters, that every `$ref` resolves, that security requirements reference defined schemes, and that `required` schema properties exist. For full validation against the official schema and style rules, run a dedicated linter such as Redocly CLI or Spectral, for example `npx @redocly/cli lint openapi/openapi.json`.

---

## Check yourself

### 1. How do you express a nullable string in OpenAPI 3.1? `Junior`

<details>
<summary>Show answer</summary>

With a JSON Schema type array: `{ "type": ["string", "null"] }`. The `nullable: true` keyword from OpenAPI 3.0 no longer exists in 3.1, because 3.1 schemas are standard JSON Schema 2020-12.

</details>

### 2. What is the `components` section for? `Junior`

<details>
<summary>Show answer</summary>

It holds reusable definitions (schemas, parameters, headers, responses, request bodies, security schemes, examples) that operations reference with `$ref`. Reuse keeps the API consistent (one `Problem` schema for all errors, one `Cursor` parameter for all lists) and makes changes in one place.

</details>

### 3. How can OpenAPI describe the webhooks your API sends? `Mid`

<details>
<summary>Show answer</summary>

OpenAPI 3.1 added a top-level `webhooks` map. Each entry is a Path Item describing the request your service sends to subscribers (method, headers such as signature headers, the payload schema) and the responses you expect back. Earlier versions could only approximate this with callbacks attached to a subscription operation.

</details>

### 4. How do you keep an OpenAPI document from drifting away from the implementation? `Mid`

<details>
<summary>Show answer</summary>

Make the document part of the build: keep it in the same repository, validate and lint it in CI, check for breaking changes against the last release, and run contract tests that validate real responses (and requests) against the schemas. Generating it from code helps too, as long as the output is reviewed and enriched with examples and error responses.

</details>

---

[&larr; Previous: File Uploads](13-file-uploads.md) | [Next: Laravel Implementation Notes &rarr;](15-laravel-implementation-notes.md)
