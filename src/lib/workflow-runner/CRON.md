# Scheduled workflows — the cron hook

There is no native Workers cron trigger in this repo. The app deploys
as a Cloudflare Worker through Foundable's build (TanStack Start +
Nitro, Cloudflare preset — see `vite.config.ts`); there is no
`wrangler.toml` and no `scheduled` handler entry point in
`src/server.ts`, and Foundable controls the deployment, so a
`[triggers] crons` binding cannot be wired from here. The secured
endpoint below is the deliverable instead.

## Endpoint

```
POST /api/workflows/cron
x-cron-secret: <CRON_SECRET>
```

- `CRON_SECRET` is a server env var (set in Foundable Secrets). When
  it is unset the endpoint answers 503; a wrong secret answers 401.
- The endpoint scans every enabled workflow whose trigger kind is
  `schedule` and runs the ones that are due. Response:

```json
{
  "checked": 3,
  "ran": [{ "workflowId": "…", "run": { "id": "…", "status": "succeeded", "steps": […] } }],
  "skipped": [{ "workflowId": "…", "reason": "Not due yet." }]
}
```

## What "due" means

A schedule trigger's config carries `intervalMinutes` (a number).
A workflow is due when it has never run, or its last run finished
more than `intervalMinutes` ago. There is no cron-expression
evaluator in this repo: the external caller decides how often to
knock (call at least as often as the smallest interval you use).
Workflows with no `intervalMinutes` are listed in `skipped`, never run.

## Wiring an external caller

Any caller that can POST with a header works, for example:

- **cron-job.org** — create a job, URL
  `https://forgeai.foundable.app/api/workflows/cron`, POST, header
  `x-cron-secret: <CRON_SECRET>`, every 5 minutes.
- **GitHub Actions** — a `schedule:` workflow with a `curl` step and
  the secret stored as an Actions secret.
- **UptimeRobot / healthchecks.io** — a keyword monitor cannot POST
  a header; use a service that supports custom headers.

## Studio display

A schedule workflow's API record carries `runnable` + `runnableReason`:

- `runnable: true` when `CRON_SECRET` is set — the workflow fires
  when the cron endpoint is called.
- `runnable: false` when it is not set — "Not live yet: set
  CRON_SECRET and point an external cron caller at
  POST /api/workflows/cron."

The Studio must never show a schedule workflow as live while
`runnable` is false, even if an external caller was once configured:
the flag is the source of truth.
