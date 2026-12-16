# 13. File Uploads

Three ways to accept files (multipart, direct-to-storage with pre-signed URLs, resumable uploads), how to validate them safely, and how to serve them back.

[Back to contents](../README.md#contents)

---

## Option 1: multipart/form-data to your API

The simplest approach: the client sends the file and any metadata in one `multipart/form-data` request ([RFC 7578](https://www.rfc-editor.org/rfc/rfc7578)).

```http
POST /projects/proj_8f14e45f/attachments HTTP/1.1
Authorization: Bearer eyJhbGciOi...
Content-Type: multipart/form-data; boundary=----form-boundary-7MA4YWxk

------form-boundary-7MA4YWxk
Content-Disposition: form-data; name="description"

Signed contract
------form-boundary-7MA4YWxk
Content-Disposition: form-data; name="file"; filename="contract.pdf"
Content-Type: application/pdf

%PDF-1.7 ...binary data...
------form-boundary-7MA4YWxk--
```

```http
HTTP/1.1 201 Created
Location: /attachments/att_5521
Content-Type: application/json

{ "id": "att_5521", "filename": "contract.pdf", "content_type": "application/pdf", "size": 284113 }
```

Good for small files (avatars, documents up to a few megabytes). For large files, every byte passes through your application servers, ties up workers and hits request size and timeout limits.

Sending raw bytes (`Content-Type: application/pdf` with the file as the body, for example `PUT /attachments/att_5521/content`) is a valid alternative when there is no metadata to send alongside.

## Option 2: direct upload with pre-signed URLs

For large files, let clients upload **directly to object storage** (S3 or a compatible service) using a short-lived, pre-signed URL. Your API only handles small JSON requests:

1. `POST /uploads` with the filename, content type and size. The API validates them, creates a pending upload record and returns a **pre-signed URL** valid for a few minutes, restricted to that object key, content type and maximum size.
2. The client `PUT`s the file to that URL.
3. The client calls `POST /uploads/{id}/complete` (or the storage service notifies your API), and the API verifies the object (size, type, checksum, malware scan) before marking it available.

```http
POST /uploads HTTP/1.1
Content-Type: application/json

{ "filename": "site-survey.mp4", "content_type": "video/mp4", "size": 734003200 }

HTTP/1.1 201 Created
Content-Type: application/json

{
  "id": "upl_7f3a",
  "upload_url": "https://storage.example.com/uploads/upl_7f3a?X-Amz-Signature=...",
  "method": "PUT",
  "headers": { "Content-Type": "video/mp4" },
  "expires_at": "2026-12-16T09:45:00Z"
}
```

Never let the client choose the storage key, and treat the uploaded object as untrusted until it is verified.

## Option 3: resumable uploads

On mobile networks, a 700 MB upload that fails at 95% and restarts from zero is a terrible experience. Resumable uploads split the transfer so it can continue from the last received byte: the **tus** open protocol, multipart uploads in object storage, or the IETF's work on resumable uploads for HTTP. Use an existing implementation rather than designing your own chunking protocol.

## Validate uploads as hostile input

- **Limit size** at every layer (web server, framework, application) and return `413 Content Too Large` when exceeded.
- **Allow-list types** and verify the actual content, not just the extension or the client-provided `Content-Type`, which are trivial to fake. Checking the file's **magic bytes** is a cheap first step; return `415 Unsupported Media Type` for anything else.
- **Never use the client's filename for storage**: generate a random key, and keep the original name only as sanitized metadata. Filenames can contain path traversal (`../../`), control characters or very long strings.
- **Store outside the web root** (or in object storage), so an uploaded `.php` or `.html` file can never be executed by your server.
- **Scan for malware** where users share files with each other, and re-encode images if you display them, which also strips metadata such as GPS coordinates.
- **Apply authorization** to both upload and download endpoints.

```js run
const SIGNATURES = [
  { type: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // "%PDF-"
];

function sniffType(buffer) {
  const match = SIGNATURES.find(({ bytes }) => bytes.every((byte, i) => buffer[i] === byte));
  return match?.type ?? null;
}

function validateUpload({ declaredType, buffer, maxBytes }) {
  if (buffer.length > maxBytes) return { status: 413 };
  const actual = sniffType(buffer);
  if (!actual) return { status: 415, reason: 'unsupported file type' };
  if (actual !== declaredType) return { status: 415, reason: `declared ${declaredType}, but content is ${actual}` };
  return { status: 201, type: actual };
}

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const pdf = Buffer.from('%PDF-1.7\n...');
const script = Buffer.from('<?php system($_GET["c"]); ?>');

console.log(JSON.stringify(validateUpload({ declaredType: 'image/png', buffer: png, maxBytes: 1024 })));       // → {"status":201,"type":"image/png"}
console.log(JSON.stringify(validateUpload({ declaredType: 'image/png', buffer: pdf, maxBytes: 1024 })));       // → {"status":415,"reason":"declared image/png, but content is application/pdf"}
console.log(JSON.stringify(validateUpload({ declaredType: 'image/jpeg', buffer: script, maxBytes: 1024 })));   // → {"status":415,"reason":"unsupported file type"}
console.log(JSON.stringify(validateUpload({ declaredType: 'application/pdf', buffer: pdf, maxBytes: 4 })));    // → {"status":413}
```

Magic bytes are a first filter, not proof that a file is safe: a file can start with valid PNG bytes and still contain a malicious payload. Combine them with re-encoding, scanning and safe serving.

## Serving files back

- Serve user uploads from a **separate domain** (or a CDN domain) to isolate them from your application's cookies and origin.
- Send `Content-Type` from your own records, plus `X-Content-Type-Options: nosniff`, and `Content-Disposition: attachment` for types that browsers could render as active content (HTML, SVG).
- For private files, return **short-lived signed download URLs** instead of proxying every byte through the API.

---

## Check yourself

### 1. Why is the `Content-Type` sent by the client not enough to validate an upload? `Junior`

<details>
<summary>Show answer</summary>

The client controls it completely: anyone can send a PHP script or an HTML page labelled `image/png`. Validate the actual content (magic bytes, then decoding or re-encoding the file with a proper library), enforce an allow-list of types and a size limit, and store the file under a random, server-chosen name outside the web root.

</details>

### 2. When would you use pre-signed URLs instead of uploading through the API? `Mid`

<details>
<summary>Show answer</summary>

For large files or high volumes. Direct uploads to object storage keep large request bodies off your application servers (no tied-up workers, no request size or timeout problems) and scale with the storage service. The API still controls the process by issuing short-lived, narrowly scoped URLs and verifying the object when the upload completes.

</details>

### 3. Which status codes fit a file that is too large and a file of a forbidden type? `Junior`

<details>
<summary>Show answer</summary>

`413 Content Too Large` for a body that exceeds the size limit, and `415 Unsupported Media Type` for a file type the endpoint does not accept. Both should come with a problem details body stating the limit or the accepted types.

</details>

### 4. Why serve user-uploaded files from a separate domain? `Senior`

<details>
<summary>Show answer</summary>

If a malicious file (an HTML page or an SVG with scripts) is rendered by the browser on your main domain, its scripts run with your origin's privileges: they can read data from your app and make authenticated requests. A separate, cookie-less domain isolates uploaded content, especially combined with `X-Content-Type-Options: nosniff`, correct content types and `Content-Disposition: attachment`.

</details>

---

[&larr; Previous: Webhooks](12-webhooks.md) | [Next: Documentation with OpenAPI &rarr;](14-openapi-documentation.md)
