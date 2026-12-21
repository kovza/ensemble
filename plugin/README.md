# Ensemble Board

![Ensemble Board icon: woven threads](.claude-plugin/icon.png)

One live board for all your Claude Code sessions: what each one is doing,
which ones need you, and what Claude said last. It works in the terminal, in
the Claude Code panel in VS Code or Cursor, and in the desktop app, and shows
cloud sessions too where Claude Code's remote tools are connected.

Ensemble is a concept by kovza. It is not affiliated with or endorsed by
Anthropic.

## Install

```
/plugin install ensemble-board --marketplace kovza/ensemble
```

Then start a new session. In the desktop app, click **+** next to the prompt
box, then **Plugins**, then **Add marketplace** with `kovza/ensemble`.

## Open the board

A row above the prompt counts your board, such as `14 on your board · 2 need
you`. Click **Open board** to open it beside your session, or type
`/ensemble` to open it over the whole window.

## Settings

**Refresh speed** sets how often the board checks your sessions: Normal
(every 3 s, cloud every 15 s), Fast, Relaxed (cloud every minute) or Local
only (no cloud calls). Change it in `/config`.

## Privacy and security

Ensemble only reads, and it runs on your computer.

- **Files it reads:** the small status file of each running session in
  `~/.claude/sessions/`, and Claude Code's transcripts in
  `~/.claude/projects/`. One guard in the code refuses every other path.
- **Credential files:** never read. The guard keeps Claude Code's sign-in
  file, the keychain, and `.key`, `.pem` and `.env` files closed to it.
- **Cloud sessions:** read only through two read-only tools of Claude Code's
  own remote connection. `list_sessions` lists your 50 newest sessions at
  each cloud check (every 15 s, every minute on Relaxed). `list_events` reads
  the latest events, up to 100 a call, of at most 4 sessions that changed,
  and of a cloud conversation you open. On Local only neither is called.
- **Sends nothing anywhere:** no network requests of its own, no telemetry,
  no model calls, no programs run, nothing downloaded, no prompts or messages
  sent to any session.
- **Writes** only its own store of session ids, times and flags (pins, closed
  tiles, Freeze). Text from a session is masked for keys, tokens and
  passwords before it is kept or drawn, and is never stored or logged.

## Limits

Read-only for now: open the session itself to answer it. Claude Code
sessions only.

Full documentation, screenshots and the source:
[github.com/kovza/ensemble](https://github.com/kovza/ensemble).

## License

MIT. See `LICENSE`.
