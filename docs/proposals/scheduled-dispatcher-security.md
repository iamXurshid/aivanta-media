# Scheduled dispatcher security review (after fbe37a9)

Status: review notes only. Nothing here was deployed. The platform behavior
described below has NOT been verified on a deploy of this site.

## Question

Can a `cron-*.mjs` scheduled dispatcher tell, inside its own handler, that an
invocation came from the Netlify scheduler rather than from an ordinary HTTP
POST?

## What the official docs say (checked 2026-12-21)

- Scheduled Functions docs (https://docs.netlify.com/build/functions/scheduled-functions/):
  - "Scheduled functions only run on their schedule for published deploys and,
    similar to event-triggered functions, you can't invoke them directly with a URL."
  - "You can't invoke scheduled functions directly with a URL."
  - The request body is a JSON object with a `next_run` property (the next
    scheduled invocation time, ISO-8601).
  - Scheduled functions have a 30 second execution limit.
  - Deploy Previews and branch deploys do not trigger schedules automatically;
    they can be run manually with "Run now" in the Netlify UI.
  - Locally, Netlify Dev serves the function on a URL path, and the docs say
    those URL invocations are for interactive debugging only.
- Functions API docs (https://docs.netlify.com/build/functions/api/), `schedule`:
  - "When set, the function runs on the schedule and does not accept incoming
    web requests."
- Neither page documents a signature, secret, or other credential that the
  scheduler attaches to the invocation and that the handler could verify.
- The `Context` object documented for handlers has no documented field that
  identifies a scheduled invocation.
- Local Netlify tooling (`@netlify/functions-dev`, `netlify-cli`) adds the header
  `x-nf-event: schedule` when it emulates a scheduled call locally. This header
  is not documented as an authentication signal, and any HTTP client can send
  it. It is not trusted here. IP headers are not trusted either.

## Conclusion

- There is no documented, reliable mechanism for the handler to authenticate
  that an invocation came from the Netlify scheduler.
- The only documented protection is platform-level: a scheduled function does
  not accept incoming web requests / cannot be invoked directly by URL. That
  protection lives in Netlify's routing, outside our code, and it can only be
  confirmed on a deployed site. It has not been confirmed for this branch,
  because this branch was not deployed.
- `next_run` and every other request body value are NOT authentication. The body
  shape is public (documented), so anyone who could reach the function could
  send `{"next_run":"<ISO-8601>"}`.
- The dispatcher's checks (POST only, no query string, body must be exactly
  `{ next_run: <ISO-8601> }`) are shape validation only. They reject malformed
  requests; they do not reject a well-formed forged request.
- No fake protection was added.

## Local observation (handler logic only, NOT platform behavior)

Directly calling each dispatcher handler in Node with mocked `fetch`:

| Dispatcher | GET | empty POST | POST `{"next_run":"..."}` |
|---|---|---|---|
| cron-agent-worker | 405 | 400 | 200, runWorker executed |
| cron-marketing-publish-worker | 405 | 400 | 200, runWorker executed |
| cron-meta-token-refresh | 405 | 400 | 200, runWorker executed |
| cron-social-token-refresh | 405 | 400 | 200, runWorker executed (stopped inside: encryption key not set in probe) |
| cron-video-batch-worker | 405 | 400 | 503, runWorker executed (stopped inside: video provider not configured in probe) |

This shows the handler itself accepts any well-formed scheduled-shaped body. It
says nothing about whether Netlify routes external URLs to these functions.

Each `cron-*.mjs` exports only `default` and `config = { schedule }`, with no
`path`. The worker business logic (`runWorker`) is called directly in-process.

## Residual risk and options (decision for the owner)

If a deployed check shows that external URLs DO reach a scheduled dispatcher,
the in-code options that do not rely on request contents are limited:

1. Ask Netlify Support to confirm the deployed routing behavior for scheduled
   functions on this site.
2. Move the schedule trigger to a component that can authenticate its caller
   (for example a scheduler that calls the existing HMAC-protected worker HTTP
   endpoints with a server-side signature). This changes architecture and needs
   approval.

The six worker HTTP endpoints (`agent-worker`, `marketing-publish-worker`,
`meta-token-refresh`, `social-token-refresh`, `video-batch-worker`,
`youtube-private-test-upload-background`) keep HMAC-SHA256, timestamp, nonce,
replay protection, and signature binding to worker name and payload.
