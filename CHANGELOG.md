# Changelog

## [0.8.0]

The package now serves two extensions, split so the mechanisms can be
enabled and measured independently via `pi config`:

- **pi-unhappy-index.ts** — the crime watches (cat-write, python) and
  the outstanding-displeasure counter with its redemption arc. Edit
  failures no longer touch it.
- **edit-recovery-ladder.ts** — the two-step edit failure ladder
  (read → read-and-overwrite), extracted unchanged. Its messages carry
  the new `edit-recovery-ladder` customType instead of `unhappy-index`.

The ladder's hint wording, per-path strikes, and toolset arming are
unchanged; disabling one extension no longer disables the other.

## [0.7.0]

The counter becomes outstanding displeasure, and the crime family becomes
pure shell-based file mutation.

- **cat-read is retired.** Measured across 223 catches in the author's
  sessions: 49% were piped filtering (the sanctioned verification loop),
  40% were heredoc writes the old hint answered with the wrong tool
  ("use read"), only 11% matched the advice. Reads are not a crime.
- **cat-write is kept, retargeted to `write`.** `cat >`/heredoc output
  redirects are a write-tool substitution: "Do not create or overwrite
  files with `cat`. Use the `write` tool." The trigger is shape-specific
  (`cat` with an output redirect before any pipe or semicolon), so it
  needs no exemption sentence.
- **Redemption arc.** A successful `edit` or `write` redeems one strike
  (both shapes are the same crime — one account). First redemption of a
  cycle: `[unhappy=N] good job. Keep it up until 0.` (once). Reaching
  zero: `[happy] all caught up.` Further redemptions are silent; the
  balance floors at 0; a new catch re-arms the praise cycle.

## [0.6.1]

The python hint now states its own exemption: "If you are not editing a
file, that is fine." The trigger matches any `python` in a bash command,
but measured across the author's sessions 54% of the hints it fired hit
computation (`python -c` for math/JSON) or plain script runs that were
doing nothing wrong — and some models responded by switching interpreters
(node/jq/awk) in alarm instead of using `edit`. The regex stays (the
heredoc crime it exists for is 43% of observed usage); the wording now
keeps the scold aimed at editing, not at python.

## [0.6.0]

Two-step recovery ladder for failed edits. Strike one (0.5.0 behavior,
unchanged): `hint: The edit failed. Use the read tool to read <path>
before editing again.` Strike two — a second consecutive failure on the
same path: `hint: The edit failed again. Read <path> and overwrite it with
the write tool.` When edit is not working for this model and file, the
flat single-string overwrite is the empirically safe escape (measured in
the author's GLM sessions: 1,449 `write` calls, 0 validation failures,
against 100 on nested `edits[]`). Strikes are per path; a successful
edit or `write` of the path clears them, a `read` does not (read-then-
fail is exactly the loop the second step interrupts), and `session_start`
clears all. Step two arms only while both `read` and `write` are active;
without `write` the ladder stays at step one. Recovery guides remain
untagged and never bump the `[unhappy=N]` counter.

## [0.5.0]

New edit-failure nudge: a failed `edit` sends `hint: The edit failed. Use
the `read` tool to read `<path>` before editing again.` as its own
message. A failed edit means stale content; demanding the read cuts the
python-heredoc detour before it starts. It is a recovery guide, not a
catch — no `[unhappy=N]` tag, no counter bump; the index stays on bash
crimes. Arms only while `read` is active, like every other watch.

## [0.4.0]

Context injection: the reminder now travels as its own custom message
(`pi.sendMessage`, `triggerTurn: false`) instead of being prepended to the
bash tool result. The result is returned verbatim — a hint line inside
the output reads as something the command printed; a separate
harness-authored message, delivered after the turn's tool results are in
history and before the next model request of the same run, keeps the
scolding clearly scolding. The hint wording, `[unhappy=N]` tagging, one
bump per caught command, and toolset-aware arming are unchanged.

## [0.3.0]

Back to the original shape, minus grep — exactly two watches remain:

- `cat` → read
- `python` → edit (the heredoc after an edit wall; the reason this
  extension exists)

Removed the grep/rg, head/tail, sed -i/perl, tee/dd, find/fd, and ls
watches added in 0.2.0. Session data said why: piped grep is the happy
path (verification half of the edit loop), head/tail mostly truncate
output, sed is mostly range reads, ls does not affect model behavior, and
happy usage cannot be enumerated — a minimal list keeps `[unhappy=N]`
counting the thing that matters. Arming from the live toolset stays.

## [0.2.1]

- python is classified under `edit`: any `python`/`python3` in a bash
  command counts as an edit substitution — one hint, one unhappy bump —
  exactly like every other watch. (Previously it pointed at read+edit
  together.)

## [0.2.0]

Toolset-aware upgrade. The extension now watches every pre-configured tool,
not just read/edit/grep:

- New watches: `head`/`tail` → read, `sed -i`/`perl -i` → edit,
  `tee`/`dd of=` → write, `find`/`fd` → find, `ls` → ls. The python hint
  (read+edit) and the grep/rg hint are unchanged.
- Watches arm from the live toolset: each result re-checks
  `pi.getActiveTools()`, and a watch fires only while at least one of its
  target tools is active. Tools removed via `defaultTools`, `--tools`, or
  `setActiveTools` stop producing hints, and multi-target hints name only
  the tools that remain. With no `getActiveTools()` on the running core,
  everything arms as before.
- Unhappy index behavior is unchanged: one bump per caught command, reset
  on session start, `/reload`, or restart.

## [0.1.0]

Initial release: bash results caught using `cat`, `python`, or `grep`/`rg`
get a one-line nudge back to the matching tool, and every catch bumps the
`[unhappy=N]` index.
