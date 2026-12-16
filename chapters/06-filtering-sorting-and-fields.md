# 6. Filtering, Sorting and Sparse Fields

Query parameter conventions for filtering, sorting, searching, selecting fields and including related resources, plus the validation that keeps them safe and fast.

[Back to contents](../README.md#contents)

---

## Filtering

Use query parameters named after the fields they filter. Two common styles:

```http
GET /tasks?status=open&assignee_id=usr_42&due_before=2026-12-31
GET /tasks?filter[status]=open&filter[assignee_id]=usr_42
```

The flat style is simpler to read and document; the bracketed style (used by JSON:API and Laravel's popular query-builder packages) groups filters and avoids clashes with other parameters such as `page` or `sort`. Pick one.

Conventions that scale:

- **Multiple values**: a comma-separated list, `status=open,in_progress`, meaning "any of".
- **Ranges**: suffixes or operators, such as `created_after`/`created_before`, or `filter[amount][gte]=1000`. Keep the set of operators small and documented.
- **Dates** in RFC 3339 (`2026-12-16` or `2026-12-16T00:00:00Z`), and say whether the boundaries are inclusive.
- **Booleans** as `true`/`false`.
- **Free-text search** in its own parameter, `q=invoice`, so it is clear that it is not an exact match.

## Sorting

A single `sort` parameter with a comma-separated list of fields, where a leading `-` means descending, is the most common convention:

```http
GET /tasks?sort=-priority,due_on
```

Always add a **deterministic tie-breaker** (usually the ID) on the server, so the order is stable between requests, which [cursor pagination](05-pagination.md) depends on.

## Sparse fieldsets and includes

Let clients ask for less data, or for related data in the same request:

```http
GET /tasks?fields=id,title,status
GET /tasks/task_01JF3ZK8Q2?include=assignee,comments
```

- `fields` reduces payload size for list views and mobile clients.
- `include` avoids N+1 request patterns on the client (fetching the assignee of each task separately). On the server, implement it with eager loading so it does not turn into N+1 **queries** instead.

Only offer these where clients need them; every option is something you must support and test.

## Validate everything against allow-lists

Never pass query parameters straight into a query builder. Unvalidated filters and sorts lead to SQL injection (column names usually cannot be parameterized), leaks of hidden fields (`sort=password_hash` reveals ordering), and expensive queries on unindexed columns.

```js run
const ALLOWED_FILTERS = { status: ['open', 'in_progress', 'done'], assignee_id: null };
const ALLOWED_SORTS = new Set(['created_at', 'due_on', 'priority']);
const ALLOWED_FIELDS = new Set(['id', 'title', 'status', 'due_on', 'priority']);

function parseListQuery(queryString) {
  const params = new URLSearchParams(queryString);
  const errors = [];
  const filters = {};

  for (const [name, allowedValues] of Object.entries(ALLOWED_FILTERS)) {
    if (!params.has(name)) continue;
    const values = params.get(name).split(',');
    const invalid = allowedValues ? values.filter((v) => !allowedValues.includes(v)) : [];
    if (invalid.length) errors.push(`Invalid ${name}: ${invalid.join(', ')}`);
    else filters[name] = values;
  }

  const sort = (params.get('sort') ?? '-created_at').split(',').map((field) => {
    const direction = field.startsWith('-') ? 'desc' : 'asc';
    const column = field.replace(/^-/, '');
    if (!ALLOWED_SORTS.has(column)) errors.push(`Cannot sort by ${column}`);
    return { column, direction };
  });
  sort.push({ column: 'id', direction: sort.at(-1).direction }); // stable tie-breaker

  const fields = params.has('fields') ? params.get('fields').split(',') : [...ALLOWED_FIELDS];
  for (const field of fields) if (!ALLOWED_FIELDS.has(field)) errors.push(`Unknown field: ${field}`);

  const unknown = [...params.keys()].filter((k) => !(k in ALLOWED_FILTERS) && !['sort', 'fields', 'cursor', 'limit'].includes(k));
  for (const name of unknown) errors.push(`Unknown parameter: ${name}`);

  return errors.length ? { errors } : { filters, sort, fields };
}

const ok = parseListQuery('status=open,in_progress&sort=-priority&fields=id,title');
console.log(JSON.stringify(ok.filters)); // → {"status":["open","in_progress"]}
console.log(ok.sort.map((s) => `${s.column} ${s.direction}`).join(', ')); // → priority desc, id desc

const bad = parseListQuery('status=archived&sort=password_hash&colour=red');
console.log(bad.errors.join(' | ')); // → Invalid status: archived | Cannot sort by password_hash | Unknown parameter: colour
```

Respond to invalid parameters with `400 Bad Request` and a [problem details](04-error-format-problem-details.md) body listing them. Rejecting **unknown** parameters (instead of ignoring them) catches client typos such as `stauts=open`, which would otherwise silently return unfiltered data.

## Performance

- Index the columns you allow filtering and sorting on, in the combinations clients use (`(status, created_at, id)`).
- Limit free-text search to a proper search index or full-text index; `LIKE '%term%'` on a large table does not scale.
- Cap the number of values in list filters and the number of includes.

---

## Check yourself

### 1. Why should sort fields be validated against an allow-list? `Junior`

<details>
<summary>Show answer</summary>

Column names in `ORDER BY` usually cannot be bound as query parameters, so passing user input through risks SQL injection. Even without injection, sorting by a hidden column (such as a password hash or internal score) can leak information through the ordering, and sorting by unindexed columns can be very expensive. Only accept documented sort fields.

</details>

### 2. What does `sort=-priority,due_on` usually mean? `Junior`

<details>
<summary>Show answer</summary>

Sort by `priority` in **descending** order (the leading `-`), then by `due_on` in ascending order for items with the same priority. The server should also add a unique tie-breaker such as `id` so that the order is fully deterministic.

</details>

### 3. Should an API ignore unknown query parameters or reject them? `Mid`

<details>
<summary>Show answer</summary>

Rejecting them with `400` is usually safer for filters: a typo like `stauts=open` would otherwise return all tasks, and the client would believe the filter worked. Ignoring unknown parameters is more forgiving for evolution (old servers, new clients), so some APIs only reject unknown parameters in the filter namespace. Whatever you choose, document it.

</details>

### 4. How can `include=comments` hurt performance if implemented naively? `Mid`

<details>
<summary>Show answer</summary>

If each resource loads its comments with a separate query, a page of 25 tasks becomes 26 queries (the N+1 problem). Implement includes with eager loading (one query per relation, using `WHERE task_id IN (...)`), limit how many related records are embedded, and restrict which relations can be included.

</details>

---

[&larr; Previous: Pagination](05-pagination.md) | [Next: Versioning and Deprecation &rarr;](07-versioning-and-deprecation.md)
