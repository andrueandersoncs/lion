---
title: Rate limits
description: Default request and token limits for each model.
---

Rate limits cap how many requests and tokens your organization sends per
minute, and how much work it has in flight at once. Usage is counted per
organization, across all of its API keys, not per key.

The table shows the default limits. The Organization page in the
[console](https://console.subq.ai) shows your organization's limits for each
model.

| Model             | Requests / min                        | Tokens / min                          | Input tokens / min                     | Output tokens / min                    | Concurrent requests                                   | Concurrent input                                          | Limit pool                                      |
| ----------------- | ------------------------------------- | ------------------------------------- | -------------------------------------- | -------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------- |
| `subq-snap-1.2`   | 1,200   | 6,000,000   | 6,000,000   | 6,000,000   | 100   | 6,000,000   | Separate   |
| `subq-savant-1.4` | 250 | 5,500,000 | 5,000,000 | 500,000 | 10 | 5,000,000 | Separate |

## How the limits combine

Every limit in a row is checked on each request. The request is refused if it
would go over any one of them.

- **Tokens / min** counts input and output together. **Input tokens / min**
  and **Output tokens / min** each count one side. With all three at 60M, 40M
  input and 30M output in one minute stay under both per-side limits, but the
  70M total goes over **Tokens / min**.
- **Token limits use an estimate.** A request is checked against an estimate of
  its tokens when it arrives, and the count is corrected to actual usage when it
  finishes. A large request can be refused before it runs.
- **Concurrent requests** counts requests that have started and not finished.
  **Concurrent input tokens** is the estimated input of those requests, added
  together. *Unlimited* means no limit is enforced.

## Limit pools

The **Limit pool** column shows whether a model shares its limits with other
models.

- **Shared:** one pool for the organization. Every Shared model counts toward
  the same numbers. If `subq-snap-1.2` and `subq-savant-1.4` are both Shared,
  their requests add up against one Requests / min limit, not one each.
- **Separate:** the model has its own limits and its own pool, matched on the
  exact model ID in the request. An alias such as `subq-savant-latest` does not
  use the separate limits of the model it points to. It counts in the shared
  pool unless the alias has limits of its own.

## When you hit a limit

The request fails with `429` and nothing is charged. Per-minute limits reset at
the start of each minute. Model requests do not return `Retry-After` or
`x-ratelimit-*` headers, so time retries in your client.

A `429` means either your organization exceeded a limit or the model is
temporarily busy. Retry both with exponential backoff and jitter.

### Chat Completions and Responses

Your organization's limit uses `error.code` `rate_limit_exceeded`. The message
names the limit, such as Requests per minute or Tokens per minute.

```json
{
  "error": {
    "message": "Requests per minute limit exceeded",
    "type": "rate_limit_error",
    "code": "rate_limit_exceeded"
  }
}
```

A busy model uses `error.code` `model_rejected_request`, with the same
`error.type`.

```json
{
  "error": {
    "message": "The model is receiving too many requests. Please retry shortly.",
    "type": "rate_limit_error",
    "code": "model_rejected_request"
  }
}
```

### Decisions

Decisions returns `detail.error_type` `rate_limit_error` for both causes.

```json
{
  "detail": {
    "error_type": "rate_limit_error",
    "message": "Rate limit exceeded. Retry after a short delay."
  }
}
```

For higher limits, [contact support](/using-the-api/support/).
