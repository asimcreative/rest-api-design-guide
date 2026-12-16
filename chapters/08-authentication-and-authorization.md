# 8. Authentication and Authorization

API keys, bearer tokens, opaque tokens vs JWTs, an overview of OAuth 2.0 flows and current best practice, scopes, and object-level authorization.

[Back to contents](../README.md#contents)

---

## Authentication vs authorization

- **Authentication** answers "who is calling?" Failure: `401 Unauthorized` with a `WWW-Authenticate` header.
- **Authorization** answers "may this caller do this, to this resource?" Failure: `403 Forbidden` (or `404` to hide existence).

Both must happen on **every request**, on the server. Hiding a button in the UI is not authorization.

## Sending credentials

Send credentials in the **`Authorization` header**, always over **HTTPS**:

```http
GET /tasks HTTP/1.1
Host: api.example.com
Authorization: Bearer eyJhbGciOiJFUzI1NiIsInR5cCI6ImF0K2p3dCJ9...
```

Never put tokens or API keys in the URL query string: URLs end up in server logs, proxy logs, browser history and `Referer` headers.

## API keys

A long random secret identifying a **project or integration** (not a person). Good for server-to-server integrations and simple developer access.

- Generate them with a cryptographically secure random generator, with enough entropy (32 bytes or more).
- Add a recognizable **prefix** (`sk_live_`, `ex_test_`) so leaked keys can be detected by secret scanners and so test and live keys are easy to tell apart.
- **Store only a hash** of the key, show it to the user once, and allow several active keys per account so keys can be **rotated** without downtime.
- Attach **scopes** and per-key rate limits, and record last-used timestamps.

```js run
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');

function generateApiKey() {
  const secret = randomBytes(32).toString('base64url');
  const key = `ex_live_${secret}`;
  const hash = createHash('sha256').update(key).digest('hex'); // store this, never the key
  return { key, hash, prefix: key.slice(0, 12) };              // keep the prefix to help users identify keys
}

function verifyApiKey(presentedKey, storedHash) {
  const presentedHash = createHash('sha256').update(presentedKey).digest();
  return timingSafeEqual(presentedHash, Buffer.from(storedHash, 'hex'));
}

const { key, hash, prefix } = generateApiKey();
console.log(key.startsWith('ex_live_'), key.length > 40); // → true true
console.log(prefix === key.slice(0, 12));                 // → true
console.log(verifyApiKey(key, hash));                     // → true
console.log(verifyApiKey(`${key}x`, hash));               // → false
```

A fast hash such as SHA-256 is fine here because the key is long and random; slow password hashes (bcrypt, Argon2) are for low-entropy, user-chosen passwords.

## Opaque tokens vs JWTs

| | Opaque token | JWT ([RFC 7519](https://www.rfc-editor.org/rfc/rfc7519)) |
| --- | --- | --- |
| What it is | A random string; the server looks it up | A signed, self-contained set of claims (`sub`, `exp`, `scope`...) |
| Validation | Database or cache lookup, or token introspection ([RFC 7662](https://www.rfc-editor.org/rfc/rfc7662)) | Verify the signature and claims locally, no lookup |
| Revocation | Immediate: delete the record | Hard before expiry: keep lifetimes short or maintain a deny-list |
| Size | Small | Larger, grows with claims |

JWTs shine when many services must validate tokens issued by a central authorization server. For a single application, opaque tokens (for example, Laravel Sanctum's personal access tokens) are simpler and easier to revoke.

If you validate JWTs, do it properly: pin the expected algorithm (never accept `alg: none` or let the token choose), verify `exp`, `nbf`, `iss` and `aud`, use a well-maintained library, and keep access token lifetimes short (minutes). A JWT payload is only **encoded**, not encrypted, so never put secrets in it.

## OAuth 2.0 in one page

OAuth 2.0 ([RFC 6749](https://www.rfc-editor.org/rfc/rfc6749)) is a framework for **delegated authorization**: a user lets a client application access their data on a resource server, without giving the client their password. An **authorization server** issues **access tokens** (usually bearer tokens, [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750)) and optional **refresh tokens**.

Which flow to use, following the current security best practice ([RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)):

| Situation | Flow |
| --- | --- |
| A user signs in to a web app, SPA or mobile app | **Authorization code with PKCE** ([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)) |
| A backend service calls an API as itself (no user) | **Client credentials** |
| Devices without a browser or keyboard (TVs, CLIs) | **Device authorization grant** ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)) |
| Implicit grant, resource owner password grant | **Do not use** (deprecated by the best current practice) |

```http
# Client credentials: a service gets a token for itself
POST /oauth/token HTTP/1.1
Host: auth.example.com
Content-Type: application/x-www-form-urlencoded
Authorization: Basic Y2xpZW50X2lkOmNsaWVudF9zZWNyZXQ=

grant_type=client_credentials&scope=tasks:read
```

```json
{ "access_token": "eyJhbGciOi...", "token_type": "Bearer", "expires_in": 900, "scope": "tasks:read" }
```

Notes: OAuth is about authorization; **OpenID Connect** adds a standard identity layer (ID tokens, user info) when you need "sign in with...". OAuth 2.1, a consolidation of OAuth 2.0 plus these best practices, is in progress at the IETF. Use an established authorization server or library rather than writing your own.

## Scopes and permissions

**Scopes** limit what a token may do (`tasks:read`, `tasks:write`, `billing:read`). They express what the **client** was granted, and they do not replace checking what the **user** is allowed to do. A request needs both: the token has the scope **and** the user has permission for that specific resource.

Design scopes around resources and access levels, keep them coarse enough to be understandable on a consent screen, and grant the minimum needed.

## Object-level authorization

The most common API vulnerability is not broken cryptography; it is forgetting to check that the caller owns the object in the URL (OWASP API Security Top 10: "Broken Object Level Authorization"). For every request that takes an ID:

1. load the object;
2. check the caller's relationship to it (owner, team member, role, tenant);
3. return `404` or `403` if the check fails.

Centralize these checks (policies, middleware, scoped queries such as `WHERE tenant_id = ?`) so a new endpoint cannot forget them, and write tests that call endpoints with **another user's** IDs.

---

## Check yourself

### 1. Why should API keys and tokens never be sent in query parameters? `Junior`

<details>
<summary>Show answer</summary>

URLs are logged and shared in many places: web server and proxy access logs, browser history, analytics tools, and the `Referer` header sent to other sites. A secret in the URL leaks through all of them. Use the `Authorization` header over HTTPS.

</details>

### 2. Which OAuth 2.0 flow should a single-page app or mobile app use? `Mid`

<details>
<summary>Show answer</summary>

The **authorization code flow with PKCE**. PKCE binds the authorization code to a one-time secret the client creates for that request, so an intercepted code cannot be exchanged by an attacker, and public clients (which cannot keep a client secret) can use the code flow safely. The implicit flow, once recommended for SPAs, is deprecated by the OAuth security best current practice (RFC 9700).

</details>

### 3. When would you choose opaque tokens over JWTs? `Mid`

<details>
<summary>Show answer</summary>

When a single application (or a few services sharing a database or cache) validates the tokens, and you value **immediate revocation**, small tokens and not exposing claims. JWTs are useful when many independent services must validate tokens without calling the issuer, at the cost of harder revocation (short lifetimes, deny-lists) and careful validation.

</details>

### 4. A token has the `tasks:write` scope. Can its holder update any task? `Mid`

<details>
<summary>Show answer</summary>

No. The scope only says the client was allowed to perform write operations on tasks **on behalf of the user**. The API must still check that the user (or service) behind the token may modify that particular task: owner, team membership, role, tenant. Scopes and object-level permissions are both required.

</details>

---

[&larr; Previous: Versioning and Deprecation](07-versioning-and-deprecation.md) | [Next: Rate Limiting &rarr;](09-rate-limiting.md)
