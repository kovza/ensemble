# Ensemble: design spec

What the board shows and how it behaves, in detail. Reviewers check the
drawing against this file (see the checklist in `CLAUDE.md`). The README is
the short version for people installing Ensemble.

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

