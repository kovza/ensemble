# Ensemble

<!-- screenshot -->

A live work board of your own Claude Code sessions. A row above the prompt
shows how many sessions need you and how many are working; **Open board** (or
`/ensemble`) opens the board over the whole window where it can (in the
terminal, its fullscreen layout). It works in the Claude Code
desktop app and in the terminal.

Ensemble is a concept by kovza. This first version is read-only and
shows Claude Code sessions only, on this computer and in the cloud; other
sources may come later.

Ensemble is not affiliated with or endorsed by Anthropic.

## What you see

Above the prompt, in every session, a row such as
`Ensemble · 2 need you · 1 working` (or `All quiet`) with an **Open board**
button. It steps aside while Claude Code shows a survey there.

The board has a heading, a status line and three lanes. The session you
opened the board in is left off it.

**The status line**, such as `2 need you · 1 working · 12 done`: each count
narrows the board to its lane, and lets go when pressed again. Below it are a
search box (title, folder and latest reply) and **All**, **Local** and
**Cloud** chips.

**The lanes**, in this order:

- **Needs you**: a question or plan waiting on you, a reply that ends by
  asking you something (a question, a decision, a merge or a review), or a
  turn that failed or that you stopped.
- **Working**: a turn still running, or waiting on another session.
- **Done**, folded to `Done · N`. Open it to see the last day's; older ones
  sit behind **Show N older**.

Pinned tiles come first in each lane, then the newest. Short throwaway
sessions (one prompt, a short reply, no tools) are left off behind
**Show N hidden**, unless pinned or needing you.

Each tile is the same height and shows:

- A header row: the source icon (a pulsing dot while working), the project
  folder, the status and how long ago it changed, such as `demo-app · Done · 3d`
- The session's title, else a short form of its first prompt
- Two lines of Claude's latest reply, markdown stripped, from its end where an
  ask usually is; or the question waiting on you, with its number of options
- Links in the reply as small chips, such as `PR #17`

Needs you is the only status in the accent color, and its tiles get an
accent edge. Pin and Hide show on hover; a pinned tile keeps its filled pin.
A hidden tile stays off the board until it needs you again.

Click anywhere on a tile to open the conversation beside the board (up to its
latest 400 messages; for a cloud session, its most recent part), in
Claude's chat style: your messages in gray bubbles on the right, replies as
plain text. If Claude asked a question, its options show as lettered rows with
the recommended one marked. On a narrow window the conversation takes the
board's place, with a **Board** button to go back. The grid is one column on a
narrow pane and up to three on a wide one.

Beside the heading are **Refresh** and **More**:

- **Refresh**: refill the board with your latest 16 sessions. Pins stay. You
  can undo it.
- **More** opens:
  - **Pause updates**: hold new items off the board. Anything that needs you
    still comes in. While paused, the status line shows `Paused · N new`.
  - **Hide all done**: take every unpinned Done tile off. A hidden item comes
    back only if it later needs you.
  - **Undo**: undo the last Refresh, Hide or Hide all done, for a minute.
  - **Presentation mode**: show folder names as Project A, B and so on, and
    hide paths, links (a pull request link keeps only `PR #17`), email
    addresses and @handles, for screenshots and demos. Personal names in
    free text can't be told apart reliably and are not masked.

Option rows and the reply bar are shown but inert, marked "Coming later".
Ensemble never answers, sends or changes anything.

Escape closes the board. **Open board** or `/ensemble` opens it again.

## Exactly what it reads

**On this computer**, Ensemble reads two kinds of files, both inside `~/.claude`, Claude Code's
configuration folder. If you moved that folder with `CLAUDE_CONFIG_DIR`, it
reads from there instead.

- `~/.claude/sessions/*.json`: one small file per running Claude Code session
  (session id, folder, name, and whether it is busy, waiting or idle). It opens
  only `.json` files and never any other file in that folder, such as `.key`
  files.
- `~/.claude/projects/<project>/<session>.jsonl`: Claude Code's saved
  transcripts. For a tile it reads the end of the file (up to 2 MB), and the
  first 64 KB once, for the session's first prompt as its title. When you open
  a conversation it reads up to the last 4 MB of that one file, then only what
  is added to it.

It reads through Claude Code's own plugin file API. About every 3 seconds it
lists those two folders and re-reads only the files whose size or
modification time changed. One guard in the code refuses every other path.

**It never reads a credential file**: not `~/.claude/.credentials.json`, the
macOS keychain, `.key`, `.pem` or `.env` files, or anything else that holds a
token or password.

**Cloud sessions** (claude.ai/code) come from Claude's own `claude-code-remote`
tools, where your session has them: only `list_sessions` and `list_events`,
both read-only, at most every 15 seconds and in the background, and a
session's events only when it changed (at most four sessions a pass, each in
turn). A call unanswered after 20
seconds is given up, and then the cloud is left alone for five minutes,
opened conversations included. Sessions that run on this computer are skipped there, since they are
read from disk. Where those tools aren't connected, the board shows local
sessions only.

**Secrets in what it shows:** text from a session (titles, replies, questions,
conversations) is masked for keys, tokens and passwords before it is kept or
drawn, first by Ensemble's own patterns and then by Claude Code's. Of a
session's folder it keeps only the folder's name, not its path. Nothing from
a session is stored on disk or written to a log.

**What it writes:** only its own small store (pins, hidden items, Pause, and
one undo step): a JSON file Claude Code keeps for each plugin, in
`~/.claude/plugins/store/`, named after the plugin (`ensemble_...json`).

**What it never does:**

- No network requests of its own (cloud sessions come through Claude's own tools)
- No telemetry
- No model calls
- No running programs
- No writes to your transcripts or projects
- No sending messages or answers

The code is small enough to check yourself:

| File | What it does |
| --- | --- |
| `hooks/register.tsx` | Wiring |
| `hooks/sources.ts` | The only file that reads from disk |
| `hooks/cloud.ts` | Cloud sessions, through the two read-only remote tools |
| `hooks/secrets.mjs` | What a secret looks like: masking, and files never to read |
| `hooks/transcript.ts` | Transcript parser |
| `hooks/board.ts` | Board rules |
| `hooks/text.ts` | Tile text: markdown stripped, link chips, presentation masking |
| `hooks/view.tsx` | Drawing |

## Install

**In a terminal Claude Code session**, at the prompt:

```
/plugin install ensemble --marketplace kovza/ensemble
```

Answer `y` to add the marketplace, then pick a scope. User scope is first;
press Enter.

**From a shell:**

```
claude plugin install ensemble --marketplace kovza/ensemble
```

**In the desktop app** (where `/plugin` doesn't run): click **+** next to the
prompt box, then **Plugins**, then **Add marketplace** with
`kovza/ensemble`, then **Add plugin**.

Then start or continue a session. Press **Open board** in the row above the
prompt, or type `/ensemble`.

**To try it from a clone without installing:**

```
claude --plugin-dir /path/to/ensemble
```

## Remove

- **Terminal prompt:** `/plugin uninstall ensemble`. To keep it but turn it
  off, run `/plugin` and disable it.
- **Shell:** `claude plugin uninstall ensemble`. Optionally run
  `claude plugin marketplace remove ensemble` to forget the marketplace.
- **Desktop app:** click **+** next to the prompt box, then **Plugins**, then
  remove Ensemble.

Ensemble changed no files of yours. Its board settings may stay behind in
`~/.claude/plugins/store/ensemble_*.json`; delete that file to remove them too.

## Development

From the repo folder:

```
claude plugin validate .
claude plugin test .
node --test scripts/
```

Turn on the secret scan before your first commit. It runs on every commit and
refuses one whose files, file names or message hold a key, token, password
or credential file:

```
git config core.hooksPath .githooks
node scripts/scan-secrets.mjs
```

Contributing rules, including the security rules and the rule against
attribution lines in commits and pull requests, live in `CLAUDE.md`.

## License

MIT. See `LICENSE`.
