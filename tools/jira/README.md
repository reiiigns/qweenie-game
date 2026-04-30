# Jira Project Sync

This folder contains a small Jira Cloud integration for Qweenie project sessions.

## Setup

1. Copy `.env.example` to `.env`.
2. Fill in:
   - `JIRA_BASE_URL`, for example `https://your-domain.atlassian.net`
   - `JIRA_CLOUD_ID`, which you can discover with `npm run jira:cloud-id -- https://your-domain.atlassian.net`
   - `JIRA_EMAIL`
   - `JIRA_API_TOKEN`
   - `JIRA_PROJECT_KEY`
3. Run `npm run jira:status` to fetch project data and generate a visual dashboard at `tools/jira/out/status.html`.

For service-account OAuth, set `JIRA_AUTH_MODE=oauth`, `JIRA_CLIENT_ID`, and `JIRA_CLIENT_SECRET` instead of `JIRA_EMAIL` and `JIRA_API_TOKEN`.

## Session Workflow

At the end of a Codex work session, write a JSON report using `tools/jira/session-template.json` as the shape, then run:

```powershell
npm run jira:push-session -- tools/jira/session-template.json
```

The push script creates one Jira issue for the session summary, plus separate issues for reported goals and bugs. It tags everything with the `codex-session` label so the dashboard can group work done from these sessions.

## Jira Permissions

The Jira account behind `JIRA_EMAIL` must have permission to browse the project and create issues. If your Jira workflow requires custom fields, edit `tools/jira/push-session.mjs` to add those fields in `buildIssuePayload`.
