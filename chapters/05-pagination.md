# 5. Pagination

Offset pagination vs cursor (keyset) pagination, their trade-offs, how to build opaque cursors, response formats and `Link` headers, and the rules that keep pages stable.

[Back to contents](../README.md#contents)

---

## Always paginate collections

Every endpoint that returns a list must be paginated from day one, with a **default page size** and a **maximum** (for example, default 25, maximum 100). Adding pagination later is a breaking change, and unbounded lists eventually take down your database or your clients.

## Offset pagination

The client asks for a page by number or offset: `GET /tasks?page=3&per_page=25` or `GET /tasks?offset=50&limit=25`. The server runs `ORDER BY ... LIMIT 25 OFFSET 50`.

**Pros**: simple, supports jumping to any page, easy to show "page 3 of 12".

**Cons**:

- **Slow for deep pages**: the database still reads and discards all skipped rows, so `OFFSET 500000` is expensive.
- **Unstable when data changes**: if items are inserted or deleted while a client pages through, items get **skipped or duplicated**.
- **Total counts are expensive** on large tables (`COUNT(*)` on every request).

The instability is easy to demonstrate:

```js run
const tasks = Array.from({ length: 6 }, (_, i) => `task-${6 - i}`); // newest first
const page = (items, number, size) => items.slice((number - 1) * size, number * size);

const first = page(tasks, 1, 3);
tasks.unshift('task-7'); // a new task is created while the client reads page 1
const second = page(tasks, 2, 3);

console.log(first.join(', '));  // → task-6, task-5, task-4
console.log(second.join(', ')); // → task-4, task-3, task-2
```

`task-4` appears twice. With deletions, items are silently skipped instead, which is worse because nobody notices.

## Cursor (keyset) pagination

The server returns an **opaque cursor** pointing just after the last item of the page; the client sends it back to get the next page: `GET /tasks?limit=25&cursor=eyJjIjoi...`. Internally, the cursor encodes the **sort key values of the last item**, and the query uses a `WHERE` condition instead of `OFFSET`:

```sql
-- sort by created_at DESC, id DESC (id breaks ties between equal timestamps)
SELECT * FROM tasks
WHERE (created_at, id) < (:last_created_at, :last_id)
ORDER BY created_at DESC, id DESC
LIMIT 26; -- one extra row tells you whether there is a next page
```

**Pros**: fast at any depth with an index on the sort columns, stable under inserts and deletes, natural fit for infinite scroll and feeds, and for syncing large datasets.

**Cons**: no jumping to page N, no cheap total count, and sorting options are limited to indexed column combinations.

A complete, runnable version of the idea:

```js run
const encodeCursor = (values) => Buffer.from(JSON.stringify(values)).toString('base64url');
const decodeCursor = (cursor) => JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));

// Sorted by createdAt DESC, then id DESC as a unique tie-breaker
const rows = [
  { id: 'task_9', createdAt: '2026-12-16T10:00:00Z' },
  { id: 'task_8', createdAt: '2026-12-16T10:00:00Z' },
  { id: 'task_7', createdAt: '2026-12-16T09:00:00Z' },
  { id: 'task_6', createdAt: '2026-12-15T18:00:00Z' },
  { id: 'task_5', createdAt: '2026-12-15T12:00:00Z' },
];

function listTasks({ limit = 2, cursor } = {}) {
  let candidates = rows;
  if (cursor) {
    const { createdAt, id } = decodeCursor(cursor);
    // equivalent of WHERE (created_at, id) < (:createdAt, :id)
    candidates = rows.filter((r) => r.createdAt < createdAt || (r.createdAt === createdAt && r.id < id));
  }
  const page = candidates.slice(0, limit + 1); // fetch one extra row
  const hasMore = page.length > limit;
  const data = page.slice(0, limit);
  const last = data.at(-1);
  return { data, next_cursor: hasMore ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null };
}

let response = listTasks();
console.log(response.data.map((t) => t.id).join(', ')); // → task_9, task_8

rows.unshift({ id: 'task_10', createdAt: '2026-12-16T11:00:00Z' }); // inserted meanwhile

response = listTasks({ cursor: response.next_cursor });
console.log(response.data.map((t) => t.id).join(', ')); // → task_7, task_6

response = listTasks({ cursor: response.next_cursor });
console.log(response.data.map((t) => t.id).join(', '), response.next_cursor); // → task_5 null
```

The new `task_10` did not shift the pages: nothing was duplicated or skipped. (String comparison works here because the RFC 3339 timestamps share the same format and time zone.)

### Cursor rules

- **Make cursors opaque** (base64url-encoded JSON is enough) and document that clients must not parse or build them. That keeps you free to change the internals.
- **Always include a unique tie-breaker** (the primary key) in the sort, otherwise rows with equal sort values can be skipped or repeated.
- **Bind the cursor to the query**: if the client changes filters or sort order, a cursor from the old query is invalid. Encode the sort in the cursor, or reject mismatches with `400`.
- **Consider signing cursors** (HMAC) if they contain anything clients should not tamper with.
- Cursors can **expire**; respond with `400` and a clear problem type when one is too old or malformed.

## Response format

Put pagination information in the body, the `Link` header ([RFC 8288](https://www.rfc-editor.org/rfc/rfc8288)), or both. A body format that works for both styles:

```json
{
  "data": [{ "id": "task_9" }, { "id": "task_8" }],
  "pagination": {
    "limit": 2,
    "next_cursor": "eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTE2VDEwOjAwOjAwWiIsImlkIjoidGFza184In0",
    "has_more": true
  },
  "links": {
    "next": "/tasks?limit=2&cursor=eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTE2VDEwOjAwOjAwWiIsImlkIjoidGFza184In0"
  }
}
```

```http
Link: </tasks?limit=2&cursor=eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTE2VDEwOjAwOjAwWiIsImlkIjoidGFza184In0>; rel="next"
```

Return **full URLs (or absolute paths) for `next`/`prev`** so clients simply follow them instead of rebuilding query strings. Make total counts optional (`?include=total`) or approximate on large tables.

## Which one to choose

| Use offset pagination for | Use cursor pagination for |
| --- | --- |
| Admin tables with page numbers | Feeds, timelines, activity logs, infinite scroll |
| Small or rarely changing datasets | Large or fast-changing tables |
| Users who need to jump to a page | Data sync and exports ("give me everything since...") |

Many public APIs use cursors by default, and it is easy to offer offset pagination additionally where page numbers are needed.

---

## Check yourself

### 1. Why can offset pagination return the same item on two pages? `Junior`

<details>
<summary>Show answer</summary>

Offsets are positions, not identities. If a new item is inserted before the current position after the client fetched page 1, everything shifts down by one, so the last item of page 1 becomes the first item of page 2. Deletions shift items the other way, causing items to be skipped.

</details>

### 2. Why does a cursor need a unique tie-breaker column? `Mid`

<details>
<summary>Show answer</summary>

If the sort column has duplicate values (several tasks created in the same second), a condition like `created_at < :last` skips the remaining rows that share the last timestamp, and `<=` repeats them. Sorting by `(created_at, id)` and comparing the pair makes every position unique, so each row appears exactly once.

</details>

### 3. Why should cursors be opaque to clients? `Mid`

<details>
<summary>Show answer</summary>

So the server can change what is inside them (different sort keys, a new encoding, a signature, an expiry) without breaking clients. If clients construct or parse cursors, their format becomes part of your public API. Document that cursors are only to be passed back unchanged.

</details>

### 4. How do you know whether there is a next page without running `COUNT(*)`? `Mid`

<details>
<summary>Show answer</summary>

Fetch `limit + 1` rows. If you get more than `limit`, there is a next page: return the first `limit` rows and build the cursor from the last returned row. This costs one extra row instead of a full count, which can be very expensive on large tables.

</details>

---

[&larr; Previous: Error Format with Problem Details](04-error-format-problem-details.md) | [Next: Filtering, Sorting and Sparse Fields &rarr;](06-filtering-sorting-and-fields.md)
