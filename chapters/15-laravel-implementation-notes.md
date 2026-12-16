# 15. Laravel Implementation Notes

How to apply this guide in a Laravel application (Laravel 11 and later, with the slim `bootstrap/app.php` skeleton): routes and resources, problem details, validation, pagination, filtering, rate limiting, caching, idempotency, Sanctum, webhooks, uploads and OpenAPI generation. The snippets are starting points; adapt names and namespaces to your app.

[Back to contents](../README.md#contents)

---

## Routes and controllers

`php artisan install:api` creates `routes/api.php` (served under the `/api` prefix) and installs Sanctum. Shallow nested resources give you the URL design from [Resources and Naming](01-resources-and-naming.md):

```php
// routes/api.php
use App\Http\Controllers\TaskController;
use Illuminate\Support\Facades\Route;

Route::middleware('auth:sanctum')->group(function () {
    Route::apiResource('projects.tasks', TaskController::class)->shallow();
});

// GET    /api/projects/{project}/tasks   projects.tasks.index
// POST   /api/projects/{project}/tasks   projects.tasks.store
// GET    /api/tasks/{task}               tasks.show
// PATCH  /api/tasks/{task}               tasks.update
// DELETE /api/tasks/{task}               tasks.destroy
```

To version the whole API, change the prefix in `bootstrap/app.php` (`->withRouting(api: __DIR__.'/../routes/api.php', apiPrefix: 'api/v1')`) or group routes under `Route::prefix('v1')`.

```php
// app/Http/Controllers/TaskController.php
public function store(StoreTaskRequest $request, Project $project): JsonResponse
{
    Gate::authorize('create', [Task::class, $project]);

    $task = $project->tasks()->create($request->validated());

    // A resource wrapping a model that was just created is sent with 201 automatically
    return (new TaskResource($task))
        ->response()
        ->header('Location', route('tasks.show', $task));
}

public function destroy(Task $task): Response
{
    Gate::authorize('delete', $task);
    $task->delete();

    return response()->noContent(); // 204
}
```

Authorize every action with policies (`Gate::authorize`, or `$this->authorize` if your base controller uses the `AuthorizesRequests` trait). For nested routes that are not shallow, use scoped bindings (`->scoped()` on resource routes, or `Route::scopeBindings()`) so `/projects/1/tasks/99` fails when task 99 does not belong to project 1.

## API resources for consistent JSON

```php
// app/Http/Resources/TaskResource.php
class TaskResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->public_id,
            'project_id' => $this->project->public_id,
            'title' => $this->title,
            'status' => $this->status->value,                       // a backed enum
            'due_on' => $this->due_on?->toDateString(),
            'estimate' => $this->estimate_amount === null ? null : [
                'amount' => $this->estimate_amount,                  // integer minor units
                'currency' => $this->estimate_currency,
            ],
            'assignee' => new UserResource($this->whenLoaded('assignee')),
            'created_at' => $this->created_at->toIso8601ZuluString(),
            'updated_at' => $this->updated_at->toIso8601ZuluString(),
        ];
    }
}
```

Resources decouple the public contract from your table columns, so renaming a column does not break clients. `whenLoaded` only includes relations you eager loaded, which pairs with an allow-listed `include` parameter. Single resources are wrapped in `data` by default; call `JsonResource::withoutWrapping()` in a service provider if you prefer no envelope, and be consistent either way.

## Problem details for every error

Laravel renders exceptions as JSON when the request "expects JSON" (an `Accept: application/json` header). Make API routes always use JSON, then convert errors to [RFC 9457 problem details](04-error-format-problem-details.md) in `bootstrap/app.php`:

```php
// bootstrap/app.php
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

->withExceptions(function (Exceptions $exceptions) {
    $exceptions->shouldRenderJsonWhen(
        fn (Request $request) => $request->is('api/*') || $request->expectsJson()
    );

    $problem = fn (int $status, array $members = [], array $headers = []) => response()->json(
        ['type' => 'about:blank', 'title' => Response::$statusTexts[$status] ?? 'Error', 'status' => $status, ...$members],
        $status,
        [...$headers, 'Content-Type' => 'application/problem+json'],
    );

    $exceptions->render(function (ValidationException $e, Request $request) use ($problem) {
        if (! $request->is('api/*')) {
            return null; // keep the default behaviour for web routes
        }

        $errors = collect($e->errors())->flatMap(fn (array $messages, string $field) => collect($messages)->map(
            fn (string $message) => ['pointer' => '#/'.str_replace('.', '/', $field), 'detail' => $message]
        ))->values()->all();

        return $problem(422, [
            'type' => 'https://api.example.com/problems/validation-error',
            'title' => 'Your request is not valid.',
            'errors' => $errors,
        ]);
    });

    $exceptions->render(function (HttpExceptionInterface $e, Request $request) use ($problem) {
        if (! $request->is('api/*')) {
            return null;
        }

        // Covers 404 (including missing models), 403, 405, 429 (with Retry-After) and abort() calls.
        // A 404 for a missing model carries the model class in its message, so it is left out.
        $status = $e->getStatusCode();
        $members = $e->getMessage() !== '' && $status < 500 && $status !== 404 ? ['detail' => $e->getMessage()] : [];

        return $problem($status, $members, $e->getHeaders());
    });
})
```

Also handle `AuthenticationException` (render a `401` problem with a `WWW-Authenticate: Bearer` header) and make sure unexpected exceptions produce a generic `500` problem without details when `APP_DEBUG` is `false`. Never run production with `APP_DEBUG=true`: the debug page leaks configuration and stack traces.

## Validation

Form requests keep validation out of controllers:

```php
class StoreTaskRequest extends FormRequest
{
    public function rules(): array
    {
        return [
            'title' => ['required', 'string', 'max:200'],
            'priority' => ['sometimes', 'integer', 'between:1,5'],
            'due_on' => ['nullable', 'date_format:Y-m-d'],
            'estimate.amount' => ['required_with:estimate', 'integer', 'min:0'],
            'estimate.currency' => ['required_with:estimate', 'string', 'size:3'],
        ];
    }
}
```

Use `$request->validated()` (never `$request->all()`) to create and update models, which also protects against mass assignment of fields the client should not control.

## Pagination, filtering and sorting

```php
public function index(Request $request, Project $project): AnonymousResourceCollection
{
    $validated = $request->validate([
        'status' => ['sometimes', 'array'],
        'status.*' => [Rule::enum(TaskStatus::class)],
        'sort' => ['sometimes', Rule::in(['created_at', '-created_at', 'due_on', '-due_on'])],
        'limit' => ['sometimes', 'integer', 'between:1,100'],
    ]);

    $sort = $validated['sort'] ?? '-created_at';
    $direction = str_starts_with($sort, '-') ? 'desc' : 'asc';

    $tasks = $project->tasks()
        ->when($validated['status'] ?? null, fn ($query, $statuses) => $query->whereIn('status', $statuses))
        ->orderBy(ltrim($sort, '-'), $direction)
        ->orderBy('id', $direction)                          // unique tie-breaker for stable cursors
        ->cursorPaginate($validated['limit'] ?? 25)
        ->withQueryString();

    return TaskResource::collection($tasks);
}
```

`cursorPaginate` implements keyset pagination and returns `data`, `links.next`/`links.prev` and `meta.next_cursor`; use `paginate` or `simplePaginate` when you need page numbers. Here `status` is passed as `status[]=open&status[]=done`; parse a comma-separated value yourself if you prefer that style. For many filters, the `spatie/laravel-query-builder` package provides `allowedFilters`, `allowedSorts`, `allowedFields` and `allowedIncludes`, which implement the allow-lists from [Filtering, Sorting and Sparse Fields](06-filtering-sorting-and-fields.md).

## Rate limiting

Define limiters in `AppServiceProvider::boot()` and apply them with the `throttle` middleware:

```php
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Support\Facades\RateLimiter;

RateLimiter::for('api', function (Request $request) {
    return $request->user()
        ? Limit::perMinute(600)->by('user:'.$request->user()->id)
        : Limit::perMinute(60)->by('ip:'.$request->ip());
});

RateLimiter::for('login', fn (Request $request) => [
    Limit::perMinute(5)->by('login:'.$request->ip().'|'.strtolower((string) $request->input('email'))),
]);
```

```php
// bootstrap/app.php: apply the "api" limiter to the api middleware group
->withMiddleware(function (Middleware $middleware) {
    $middleware->throttleApi();
})

// routes/api.php
Route::post('/login', LoginController::class)->middleware('throttle:login');
```

The throttle middleware adds `X-RateLimit-Limit` and `X-RateLimit-Remaining` headers, and responds to excess requests with `429` plus `Retry-After` (rendered as a problem by the exception handler above). Use a shared cache store such as Redis in production so all servers share the counters. If your app runs behind a load balancer, configure trusted proxies so `$request->ip()` is the client's address, not the proxy's.

## Caching and conditional requests

For read endpoints, the built-in `cache.headers` middleware sets `Cache-Control` and an `ETag` (an MD5 hash of the body), and returns `304` when `If-None-Match` matches:

```php
Route::get('/currencies', CurrencyController::class)
    ->middleware('cache.headers:public;max_age=300;etag');
```

For optimistic concurrency on updates, use a `version` column (or `updated_at`) as the ETag and make the update conditional:

```php
public function update(UpdateTaskRequest $request, Task $task): TaskResource
{
    Gate::authorize('update', $task);

    $ifMatch = $request->header('If-Match');
    abort_if($ifMatch === null, 428, 'Send the If-Match header with the ETag you received.');
    abort_unless($ifMatch === '"v'.$task->version.'"', 412, 'The task was modified by someone else.');

    $updated = Task::whereKey($task->getKey())
        ->where('version', $task->version)                  // atomic check-and-set
        ->update([...$request->validated(), 'version' => $task->version + 1]);
    abort_if($updated === 0, 412, 'The task was modified by someone else.');

    return new TaskResource($task->refresh());
}
```

Return the new ETag with the response, for example in `TaskResource::withResponse()` (`$response->setEtag('v'.$this->version)`), so clients can chain updates. A query-builder `update()` skips model events and mass-assignment protection; that is fine here because the data comes from `validated()`, but be aware of it if observers must run.

## Idempotency keys

There is no built-in idempotency middleware, but the pattern from [Idempotency Keys](11-idempotency-keys.md) fits in one middleware class. `Cache::add` is atomic on the Redis and database drivers, so only one request can claim a key:

```php
class EnsureIdempotency
{
    public function handle(Request $request, Closure $next): Response
    {
        $key = $request->header('Idempotency-Key');
        abort_if($key === null || strlen($key) > 255, 400, 'A valid Idempotency-Key header is required.');

        $cacheKey = 'idempotency:'.$request->user()->getAuthIdentifier().':'.hash('sha256', $key);
        $fingerprint = hash('sha256', $request->method().' '.$request->path().' '.$request->getContent());

        if (! Cache::add($cacheKey, ['fingerprint' => $fingerprint, 'state' => 'in_progress'], now()->addDay())) {
            $record = Cache::get($cacheKey);
            abort_if($record['fingerprint'] !== $fingerprint, 422, 'This Idempotency-Key was used with a different request.');
            abort_if($record['state'] === 'in_progress', 409, 'A request with this Idempotency-Key is still being processed.');

            return response($record['body'], $record['status'], $record['headers'] + ['Idempotent-Replayed' => 'true']);
        }

        $response = $next($request);

        if ($response->getStatusCode() >= 500) {
            Cache::forget($cacheKey); // let the client retry with the same key
        } else {
            Cache::put($cacheKey, [
                'fingerprint' => $fingerprint,
                'state' => 'done',
                'status' => $response->getStatusCode(),
                'headers' => array_filter([
                    'Content-Type' => $response->headers->get('Content-Type'),
                    'Location' => $response->headers->get('Location'),
                ]),
                'body' => $response->getContent(),
            ], now()->addDay());
        }

        return $response;
    }
}
```

Register it as a route middleware alias (in `bootstrap/app.php`: `$middleware->alias(['idempotent' => EnsureIdempotency::class])`) and apply it to the endpoints that need it.

## Authentication with Sanctum (and Passport)

- **Sanctum** issues opaque personal access tokens (stored as SHA-256 hashes) with abilities, and also handles cookie-based authentication for your own SPA:

  ```php
  $token = $user->createToken('deploy-bot', ['tasks:read', 'tasks:write'])->plainTextToken; // show once

  // In a controller or policy
  abort_unless($request->user()->tokenCan('tasks:write'), 403);
  ```

  Configure token expiry (`expiration` in `config/sanctum.php`), let users list and revoke their tokens, and add a token prefix (`token_prefix`) so leaked tokens are detectable by secret scanners. The `abilities` and `ability` middleware (aliases for Sanctum's `CheckAbilities` and `CheckForAnyAbility`) check abilities at the route level once you register them.
- **Passport** is a full OAuth 2.0 authorization server (authorization code with PKCE, client credentials, refresh tokens). Use it when third-party applications need delegated access to your users' data; otherwise Sanctum is simpler.

## Webhooks

Deliver from a queued job with retries and backoff, signing each delivery as described in [Webhooks](12-webhooks.md):

```php
class DeliverWebhook implements ShouldQueue
{
    use Queueable;

    public int $tries = 8;

    public function __construct(public WebhookEndpoint $endpoint, public string $messageId, public array $payload) {}

    public function backoff(): array
    {
        return [10, 60, 300, 1800, 3600, 10800, 21600]; // seconds between attempts
    }

    public function handle(): void
    {
        $body = json_encode($this->payload, JSON_THROW_ON_ERROR);
        $timestamp = time();
        $signature = base64_encode(hash_hmac('sha256', "{$this->messageId}.{$timestamp}.{$body}", $this->endpoint->secret, true));

        Http::timeout(10)
            ->withHeaders([
                'webhook-id' => $this->messageId,
                'webhook-timestamp' => (string) $timestamp,
                'webhook-signature' => "v1,{$signature}",
            ])
            ->withBody($body, 'application/json')
            ->post($this->endpoint->url)
            ->throw(); // non-2xx: the job fails and is retried
    }

    public function failed(Throwable $exception): void
    {
        $this->endpoint->recordFailure($exception); // e.g. disable after repeated failures and notify the owner
    }
}
```

When **receiving** webhooks, verify the signature against `$request->getContent()` (the raw body) with `hash_equals`, check the timestamp, store the event ID to deduplicate, respond `200` quickly and process the event in a queued job. Packages such as `spatie/laravel-webhook-server` and `spatie/laravel-webhook-client` implement both sides if you prefer not to build them.

## File uploads

```php
$validated = $request->validate([
    'file' => ['required', 'file', 'mimes:pdf,png,jpg', 'max:10240'], // max is in kilobytes
]);

$path = $request->file('file')->store('attachments', 's3'); // generates a random file name

$attachment = $project->attachments()->create([
    'path' => $path,
    'original_name' => Str::limit($request->file('file')->getClientOriginalName(), 200),
    'mime_type' => $request->file('file')->getMimeType(), // detected from the content
    'size' => $request->file('file')->getSize(),
]);
```

The `mimes` rule checks the type detected from the file's contents, not just the extension. For large files, issue pre-signed upload URLs with `Storage::disk('s3')->temporaryUploadUrl($path, now()->addMinutes(5))`, and serve private files with `Storage::disk('s3')->temporaryUrl($path, now()->addMinutes(5))`. Also raise or lower `upload_max_filesize` and `post_max_size` in PHP and `client_max_body_size` in Nginx to match your limits.

## OpenAPI documentation

Code-first generators read your routes, form requests and resources: **Scramble** (`dedoc/scramble`) generates an OpenAPI 3.1 document with little configuration, and **Scribe** (`knuckleswtf/scribe`) generates documentation and a spec from annotations and example calls. Review the output: add examples, error responses and descriptions of behaviour (pagination, idempotency, rate limits), and validate it in CI as described in [Documentation with OpenAPI](14-openapi-documentation.md).

## Testing the contract

Feature tests are the best place to lock in API behaviour:

```php
public function test_users_cannot_read_tasks_of_other_projects(): void
{
    $task = Task::factory()->create();
    Sanctum::actingAs(User::factory()->create(), ['tasks:read']);

    $this->getJson("/api/tasks/{$task->public_id}")
        ->assertNotFound()
        ->assertHeader('Content-Type', 'application/problem+json');
}

public function test_validation_errors_use_problem_details(): void
{
    $project = Project::factory()->create();
    Sanctum::actingAs($project->owner, ['tasks:write']);

    $this->postJson("/api/projects/{$project->public_id}/tasks", ['title' => ''])
        ->assertUnprocessable()
        ->assertJsonPath('errors.0.pointer', '#/title');
}
```

Test the unhappy paths as thoroughly as the happy ones: other users' IDs, missing and expired tokens, missing scopes, invalid filters, stale `If-Match` values and reused idempotency keys.

---

## Check yourself

### 1. Why might a Laravel API return an HTML redirect instead of a `422` JSON response for validation errors? `Junior`

<details>
<summary>Show answer</summary>

Laravel decides between a JSON response and a redirect back with errors based on whether the request expects JSON, which normally means an `Accept: application/json` header. A client that forgets the header gets a `302` redirect. Configure `shouldRenderJsonWhen` in `bootstrap/app.php` so API routes always render JSON (and problem details), regardless of the `Accept` header.

</details>

### 2. What does `->shallow()` change in nested resource routes? `Junior`

<details>
<summary>Show answer</summary>

Only the collection routes (`index` and `store`, plus `create` for non-API resources) stay nested under the parent (`/projects/{project}/tasks`); the member routes (`show`, `update`, `destroy`) move to the top level (`/tasks/{task}`). That matches the recommended one-level nesting, where children are addressable directly by their own ID.

</details>

### 3. Why must cursor-paginated Eloquent queries order by a unique column? `Mid`

<details>
<summary>Show answer</summary>

The cursor stores the values of the ordering columns for the last item and the next query fetches rows "after" those values. If the ordering is not unique (many rows with the same `created_at`), rows sharing the boundary value can be skipped or repeated. Adding the primary key as the final `orderBy` makes every position unique, which Laravel's cursor paginator requires.

</details>

### 4. Why is `Cache::add` (not `Cache::has` followed by `Cache::put`) used to claim an idempotency key? `Senior`

<details>
<summary>Show answer</summary>

`has` followed by `put` is a race: two concurrent requests with the same key can both see "not present" and both process the payment. `Cache::add` stores the value only if the key does not exist, as a single atomic operation on stores such as Redis and the database driver, so exactly one request wins and the other gets `409 Conflict` or the stored response.

</details>

---

[&larr; Previous: Documentation with OpenAPI](14-openapi-documentation.md) | [Next: API Design Checklist &rarr;](16-checklist.md)
