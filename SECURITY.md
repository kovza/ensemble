# Security

## Reporting a problem

Please report a security problem privately, not in a public issue: open the
repo's **Security** tab and choose **Report a vulnerability**, or go to
<https://github.com/kovza/ensemble/security/advisories/new>. The report stays
private to the maintainer. Include the version (from `/plugin` or
`plugin/.claude-plugin/plugin.json`) and the steps to see the problem.

## What counts

Ensemble Board promises to be read-only. Anything that breaks one of these is
a security problem:

- It reads a file other than Claude Code's session status files and
  transcripts, or any credential file.
- It writes, moves or deletes a file outside its own small store.
- It sends a prompt or message to a session, runs a program, or calls a tool
  other than the two read-only cloud tools, `list_sessions` and `list_events`.
- It makes a network request of its own, calls a model, or sends telemetry.
- A key, token or password from session text is shown unmasked, stored or
  logged.

## Supported versions

Only the latest release gets fixes. Update with
`claude plugin marketplace update ensemble` and
`claude plugin update ensemble-board@ensemble`.
