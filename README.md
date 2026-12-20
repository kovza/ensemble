# Ensemble

<!-- screenshot -->

A live work board of your own Claude Code sessions. A row above the prompt
shows how many are on your board and how many need you; **Open board** (or
`/ensemble`) opens the board over the whole window where it can (in the
terminal, its fullscreen layout). It works in the Claude Code
desktop app and in the terminal.

Ensemble is a concept by kovza. This first version is read-only and
shows Claude Code sessions only, on this computer and in the cloud; other
sources may come later.

Ensemble is not affiliated with or endorsed by Anthropic.

## What you see

Above the prompt, in every session, a row such as
`Ensemble · 14 on your board · 2 need you` with an **Open board** button. It
steps aside while Claude Code shows a survey there.

The board itself is one board of tiles in a grid, filled with your latest 16
sessions. When there are more, **Show N more** opens the rest.

Each tile shows:

- A dot, if it changed since you last opened the board
- The source icon and name (the project folder)
- The session title, wrapped inside the tile (two lines at most). A title
  that would only repeat Claude's reply gives way to the session's own name
- Status: Working, Needs you, Waiting on someone else, Done, or Failed. Needs
  you means a question or plan is waiting, or Claude's last reply asks you
  something (a question, a decision, a merge or a review; for a week)
- Claude's latest reply, in its own box a shade lighter than the tile, up to
  three lines, with a toggle to show all
- How long ago it last changed
- A pin on every tile: an outline pin, filled once pinned (in the terminal,
  the editor panel and the phone apps, ○, or ● when pinned).
- A × beside the pin that takes just that tile off the board (a pinned tile
  is unpinned too). **Tile hidden · Undo** brings it straight back. Otherwise
  it stays off, through Refresh too, until Claude replies in that session
  again, it comes to need you, or you put it back.

Pinned tiles come first, under **Pinned**, and the rest under **Everything
else**. In each part, tiles waiting on you come first, then Failed, then
Working and Waiting, then Done, newest first.

One-off runs a program started with `claude -p`, where no person typed a
prompt, are left off the board unless pinned; **Put back** brings one
back. Claude Code marks each prompt with where it came from, and that mark
decides, not the text.

A Project thread that was woken several times has one tile, not one per wake:
each wake starts a new session with its own transcript, and the newest stands
for the thread. The tile takes the thread's best name: one Claude Code gave
any of its sessions, else the one it started with. A pin made on an earlier
wake stays on the thread.

If Claude asked a question, its options show as lettered rows with the
recommended one marked. An answered question shows only the pick.

Click a tile's title (in the editor panel, the › beside it) to open the
conversation beside the board (up to its latest 400 messages; for a cloud
session, its most recent part), in
Claude's chat style: your messages in gray bubbles on the right, replies as
plain text. On a narrow window the conversation takes the board's place, with a
**Board** button to go back. Sessions in the cloud show a cloud icon.

Above the grid is a count line, such as
`14 on your board · 2 pinned · Updated just now`, and these buttons:

- **Refresh**: refill the board with your latest 16 sessions. Pins stay, and
  tiles you closed with × stay off. You can undo it.
- **Freeze**: hold new items off the board. Anything that needs you still comes
  in. While frozen, the board shows `Frozen · N new`.
- **Clear board**: remove every unpinned tile. You can undo it. A cleared item
  comes back only if it later asks you something, or when you put it back.

**Hidden (N)**, beside those buttons when anything is off the board, opens
**Removed from your board** under the board: each closed, cleared or
program-run item with a **Put back** button. Press it again to fold the list
away.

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
  first 64 KB once, for the session's first prompt as its title and its Project
  thread. A session another session started, whose thread shows only further
  in, is searched once for it (up to 16 MB, as plain text). When you open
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

**What it writes:** only its own small store (pins, closed, cleared and
put-back items, Freeze, one undo step, and when you last opened the board): a JSON file Claude Code keeps for each plugin, in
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
