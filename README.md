<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
  <img src="docs/images/banner-light.png" alt="Ensemble: one live board for all your Claude Code sessions. Read-only, local and cloud sessions, in the terminal, VS Code and the desktop app." width="100%">
</picture>

Ensemble is a Claude Code plugin that shows your Claude Code sessions on one
live board: what each one is doing, which ones need you, and what Claude said
last. It works in the terminal, in the Claude Code panel in VS Code or Cursor,
and in the desktop app, and shows cloud sessions too where Claude Code's
remote tools are connected. You stop hunting through terminal tabs, editor
panels and windows.

Install it from a Claude Code terminal session:

```
/plugin install ensemble-board --marketplace kovza/ensemble
```

For the desktop app, and to update or remove it, see [Install](#install).

![The Ensemble board in a wide terminal: two pinned session tiles on top, then ten more under Everything else. Each tile shows the project folder or Cloud, the session title, a status such as Needs you, Working or Done, and Claude's latest reply](docs/images/board-terminal-wide.png)

Ensemble is a concept by kovza: a read-only Claude Code plugin that runs on
your computer. Ensemble is not affiliated with or endorsed by
Anthropic.

## Why

When you run several Claude Code sessions at once, some in the terminal, some
in your editor, some in the desktop app or the cloud, the hard part is knowing
where to look. One session is waiting on a question, another finished an hour
ago, a third is still running tests.

Ensemble puts them all on one board:

- **Every session, one tile each:** the project, the title, the status and
  Claude's latest reply.
- **Needs you comes first** (after anything you pinned): an open question, a plan to approve, or a reply
  that asks you to decide, merge or review.
- **Live:** the board updates every few seconds as your sessions work.
- **Everywhere you use Claude Code:** the terminal, the Claude Code panel in
  VS Code or Cursor, and the desktop app. Cloud sessions (claude.ai/code) too,
  where Claude Code's remote tools are connected.
- **Read-only:** it reads Claude Code's own session files on your computer,
  and cloud sessions through Claude Code's own remote tools. It makes no
  network requests of its own.

## Screenshots

**Claude Code desktop app**

![The Ensemble board in its own plugin tab in the Claude Code desktop app: Refresh, Freeze, Clear board, Undo and Hidden buttons along the top, two pinned tiles, then ten more session tiles in three columns. Each tile has a pin and a close button, its status, and Claude's latest reply on a lighter panel with Show all](docs/images/board-desktop-app.png)

**Claude Code panel in Cursor**

![The Ensemble board in the Claude Code panel inside Cursor: the same session tiles in three columns, with Refresh, Freeze, Clear board and Hidden along the top, and pin, close and open buttons on each tile](docs/images/board-editor-panel.png)

The board fits itself to the space it has: more columns in a wide window,
fewer in a narrow one.

## Install

**In a Claude Code terminal session**, at the prompt:

```
/plugin install ensemble-board --marketplace kovza/ensemble
```

Answer `y` to add the marketplace, then pick a scope. User scope is first,
so press Enter, and Ensemble is on in every project.

**From a shell:**

```
claude plugin install ensemble-board --marketplace kovza/ensemble
```

**In the desktop app** (where `/plugin` doesn't run): click **+** next to the
prompt box, then **Plugins**, then **Add marketplace** with `kovza/ensemble`,
then **Add plugin**.

Then start a new session. Ensemble needs a recent Claude Code with plugin
support.

### Update

```
claude plugin marketplace update ensemble
claude plugin update ensemble-board@ensemble
```

Then start a new session.

### Remove

- **Terminal prompt:** `/plugin uninstall ensemble-board`. To keep it but turn it
  off, run `/plugin` and disable it.
- **Shell:** `claude plugin uninstall ensemble-board`. Optionally run
  `claude plugin marketplace remove ensemble` to forget the marketplace.
- **Desktop app:** click **+** next to the prompt box, then **Plugins**, then
  remove Ensemble.

Ensemble changes no files of yours. Its board settings may stay behind in
`~/.claude/plugins/store/ensemble-board_*.json`; delete that file to remove them
too.

## Open the board

In every session, a row above the prompt counts your board, such as
`Ensemble · 14 on your board · 2 need you`, with an **Open board** button.
In the terminal, with Claude Code's fullscreen layout, there are two ways to
open it:

- **Side by side:** click **Open board**. The board opens beside your
  session, so you can keep working in Claude Code with the board next to it.

  ![A Claude Code session in the terminal on the left, with the Ensemble row above its prompt reading "12 on your board · 3 need you" and an Open board button. The Ensemble board is open beside it on the right, with pinned tiles on top and the other sessions below](docs/images/board-side-by-side.png)

- **Full window:** type `/ensemble`. The board opens over the whole window.
  Escape closes it. Where the board can't open, `/ensemble` says so.

In the Claude Code panel in VS Code or Cursor, either way opens the board in
the panel. In the desktop app, it opens in its own plugin tab.

## Settings

**Refresh speed** sets how often the board checks your sessions. Installing
from a Claude Code terminal session asks for it; left unset, it is Normal.
Change it any time in `/config` under **Refresh speed**, or with
`/plugin configure ensemble-board@ensemble`.

| Choice | Sessions on your computer | Cloud sessions |
| --- | --- | --- |
| **Normal** (default) | every 3 s | every 15 s |
| **Fast** | every 2 s | every 15 s |
| **Relaxed** | every 10 s | every minute |
| **Local only** | every 3 s | never: no cloud calls at all |

Every open Claude Code session runs its own copy of the board, so with many
sessions open, Relaxed or Local only keeps the checking lighter.

## Using the board

### Tiles

Your latest 16 sessions are on the board; **Show N more** opens the rest.
Each tile shows:

- The project folder, or **Cloud** with a cloud icon for a cloud session
- The session's title, two lines at most
- Its status: **Needs you**, **Working**, **Waiting on someone else**,
  **Done** or **Failed**
- Claude's latest reply, up to three lines, with **Show all** for the rest
- A question Claude asked, with its options lettered and the recommended one
  marked
- How long ago it changed, and a dot if it changed since you last opened the
  board

Pinned tiles come first, then everything else. Within each group, tiles that
need you come first, then Failed, then Working and Waiting, then Done, newest
first.

Open a tile's title (in the editor panel, the › beside it) to read its
conversation beside the board. On a narrow window the conversation takes the
board's place, with a **Board** button to go back.

### Pin, close and Hidden

- **Pin** (the pin icon, or ○ in the terminal and editor panel) keeps a tile
  on the board, at the top. Pinned tiles show a filled pin, or ●.
- **×** takes one tile off the board. **Tile hidden · Undo** brings it
  straight back. Otherwise it stays off, through Refresh too, until Claude
  replies in that session again or it comes to need you.
- **Hidden (N)** lists everything off the board under **Removed from your
  board**, each with **Put back**.

### Refresh, Freeze and Clear board

- **Refresh** refills the board with your latest 16 sessions. Pins stay, and
  tiles you closed stay off. You can undo it.
- **Freeze** holds new sessions off the board while you focus. Anything that
  needs you still comes in. While frozen, the board shows `Frozen · N new`.
- **Clear board** removes every unpinned tile. You can undo it. A cleared
  session comes back if it later needs you, on Refresh, or when you put it
  back.

### What it leaves off

- **One-off `claude -p` runs** that a program started and no person typed
  into stay off the board unless you put them back.
- **A Project thread** that was woken several times shows as one tile, not one
  per wake, under the thread's name.

## Privacy and security

Ensemble only reads. It runs on your computer and reads cloud sessions only
through Claude Code's own remote tools.

**What it reads.** Two kinds of files inside `~/.claude`, Claude Code's
folder (or wherever `CLAUDE_CONFIG_DIR` points):

- `~/.claude/sessions/*.json`: one small file per running session (its id,
  folder, name, and whether it is busy, waiting or idle). Only `.json` files;
  never anything else in that folder, such as `.key` files.
- `~/.claude/projects/<project>/<session>.jsonl`: Claude Code's saved
  transcripts. For a tile it reads the end of the file (up to 2 MB) and the
  first 64 KB once. For a session another session started, it searches the
  rest once (up to 16 MB) for its Project thread. When you open a
  conversation it reads up to the last 4 MB of that one file, then only what
  is added to it.

About every 3 seconds (see Refresh speed) it lists those two folders and re-reads only the files
that changed. One guard in the code refuses every other path.

**What it never reads.** Credential files. Its file guard lets through only
the two kinds of files above, so Claude Code's sign-in file, the macOS
keychain, `.key`, `.pem` and `.env` files, and anything else that holds a
token or password stay closed to it.

**Cloud sessions** (claude.ai/code) come only through two read-only tools of
Claude Code's own `claude-code-remote` connection, where your session has
them. Ensemble calls no other tool.

| Tool | What it reads | When |
| --- | --- | --- |
| `list_sessions` | Your 50 newest sessions: id, title, status, last change | Each cloud check: every 15 s (every minute on Relaxed). While the tools look missing, a call for one session, at most every 30 s, checks whether they answer |
| `list_events` | Up to 100 of a session's latest events per call; when a page holds no messages it reads one page further back (two for an open conversation) | In each check, for at most 4 sessions that changed; and when you open a cloud conversation on the board, then again when it changes, or a minute after a failed load |

On **Local only** neither is called. Where the tools aren't connected, the
board shows the sessions on your computer only. A remote call that goes
unanswered for 20 seconds pauses cloud checks for 5 minutes.

**Secrets are masked.** Text from a session (titles, replies, questions,
conversations) is masked for keys, tokens and passwords before it is kept or
drawn: first by Ensemble's own patterns, then by Claude Code's. Of a session's
folder it keeps only the folder's name, never its path. No text from a session
is stored on disk or written to a log.

**What it writes.** Only its own small store of session ids, times and flags:
pins, closed, cleared and put-back sessions, Freeze, one undo step, and when
you last opened the board. That's a JSON file Claude Code keeps for each
plugin in `~/.claude/plugins/store/`.

**What it never does:**

- No network requests of its own (cloud sessions come through Claude's own tools)
- No telemetry
- No model calls
- No running programs
- No writes to your transcripts or projects
- No sending prompts, answers or messages to any session

**What it runs and sends.** Nothing runs but Ensemble's own TypeScript,
inside Claude Code: no programs, shell commands or package installs, and
nothing is downloaded. Ensemble sends nothing anywhere itself. The only calls that leave your computer are
Claude Code's own read-only remote tools, `list_sessions` and `list_events`,
which Claude Code sends to your own claude.ai account to list your cloud
sessions and read their messages. Local only turns those off.

**What each hook does.** Ensemble hooks these four events and no others:

| Hook | What it does |
| --- | --- |
| `session.start` | Adds `/ensemble`, reads the board's saved pins and flags, reads your sessions once, and starts the refresh timer |
| `command.run` for `/ensemble` | Opens the board |
| `ui.render` for the row above the prompt | Draws the Ensemble row and its counts |
| `ui.render` for the board pane | Draws the board, or its summary when the desktop app minimizes it |

It hooks no tool calls, prompts, permissions or messages, so it can't change,
approve or block anything you or Claude do.

The code is small enough to check yourself:

| File | What it does |
| --- | --- |
| `plugin/hooks/register.tsx` | Wiring. The only file that uses Claude Code's interface directly; it hands the others just the calls in `plugin/hooks/engine.ts` |
| `plugin/hooks/sources.ts` | The only file that reads from disk |
| `plugin/hooks/cloud.ts` | Cloud sessions, through the two read-only remote tools |
| `plugin/hooks/secrets.mjs` | What a secret looks like: masking, and files never to read |
| `plugin/hooks/transcript.ts` | Transcript parser |
| `plugin/hooks/board.ts` | Board rules |
| `plugin/hooks/view.tsx` | Drawing |

## Limits

- **Read-only for now.** You can't answer a question or reply from the board:
  option rows and the reply bar are shown but marked "Coming later". Open the
  session itself to answer.
- **Claude Code sessions only.** Other tools and agents may come later.
- **Statuses are read from transcripts**, so one can lag a few seconds behind
  the session, and a session that stopped without a word shows as Failed
  after ten minutes.
- **Cloud sessions** need Claude's remote tools connected in the session you
  open the board from, and refresh about every 15 seconds (every minute on
  Relaxed). On Local only no cloud sessions show, pinned ones included. A conversation
  opened from the cloud shows its most recent part.
- **Long conversations** show their latest 400 messages.
- **Only secrets are masked.** Folder names, titles and replies show as they
  are, so check the board before you share a screenshot of it.

## FAQ

**How do I see all my Claude Code sessions in one place?**
Install Ensemble, start a new session, and click **Open board** in the
Ensemble row above the prompt, or type `/ensemble`. Your Claude Code sessions
on your computer show as tiles, plus cloud sessions where Claude Code's
remote tools are connected.

**How do I know which Claude Code session is waiting for me?**
Sessions waiting on you at the prompt, or with an open question, a plan to
approve, or a reply that asks you to decide, merge or review, show
**Needs you** and come first after anything you pinned. The row above
the prompt counts them in every session, such as `2 need you`.

**Does it show cloud sessions from claude.ai/code?**
Yes, where the session you open the board from has Claude Code's remote tools
connected. Otherwise it shows the sessions on your computer only.

**Does it work in VS Code, Cursor or the Claude Code desktop app?**
Yes. The board opens in the Claude Code panel in VS Code or Cursor, and in its
own plugin tab in the desktop app.

**Can I answer a session from the board?**
Not yet. The board is read-only: open the session itself to answer.

**Does Ensemble send my code or conversations anywhere?**
No. It reads Claude Code's own session files on your computer and makes no
network requests of its own. Cloud sessions come only through Claude Code's
own remote tools. See [Privacy and security](#privacy-and-security).

**Will it slow Claude Code down?**
Each check re-reads only the files that changed since the last one. Every
open session runs its own copy of the board, so with many sessions open, set
**Refresh speed** to Relaxed or Local only (see [Settings](#settings)).

**Does it work with other coding agents?**
No, only Claude Code for now.

**Is Ensemble made by Anthropic?**
No. It is an independent, open-source plugin, not affiliated with or endorsed
by Anthropic.

## Development

The plugin itself is the `plugin/` folder: what you install, and all that
is submitted to the plugin directory. Docs, screenshots, the secret scan and
these rules stay outside it. From the repo folder:

```
claude plugin validate plugin
claude plugin validate .
claude plugin test plugin
node --test scripts/*.test.mjs
```

To try your clone without installing it:

```
claude --plugin-dir /path/to/ensemble/plugin
```

Turn on the secret scan before your first commit. It runs on every commit and
refuses one whose files, file names or message hold a key, token, password
or credential file:

```
git config core.hooksPath .githooks
node scripts/scan-secrets.mjs
```

Every pull request runs these checks on GitHub too: the secret scan of each
commit's files and message, the script tests, validate and the plugin
tests, plus GitHub's code scanning. The type check runs only on your
computer, since its types come from a Claude Code session: once a session
has loaded the plugin (`claude --plugin-dir /path/to/ensemble/plugin`), run
`npx -p typescript tsc -p plugin --noEmit`.

Contributing rules, including the security rules, live in `CLAUDE.md`. To
report a security problem privately, see `SECURITY.md`.

## Show your support

Want a board like this built into Claude itself, across chats, projects and
Claude Code? Add a 👍 to the
[feature request](https://github.com/anthropics/claude-code/issues/119044).

If Ensemble helps you, a ⭐ on this repo helps others find it.

## License

MIT. See `LICENSE`.
