# pi-unhappy-index

A minimal pi coding agent extension. Two watches, one nudge each — plus
a two-step recovery ladder at the edit wall:

```
hint: Do not read files with `cat`. Use the `read` tool to read.
hint: Do not edit files with `python`. Use the `edit` tool to edit. If you are not editing a file, that is fine.
hint: The edit failed. Use the `read` tool to read `<path>` before editing again.
hint: The edit failed again. Read `<path>` and overwrite it with the `write` tool.
```

The python watch is the point: when the edit tool hits a wall (exact
content match, stale after format/lint), the model reaches for a python
heredoc, edits markdown badly, stops using edit for the rest of the
session, and chains straight into git commit. Catching the heredoc is
catching the loop at its head. The edit-failure ladder catches it two
steps earlier: a failed edit means the model is working from stale
content, so the first demand is to read the file. A second consecutive
failure on the same path means edit is not working for this model and
file, so the demand escalates to the flat escape — read it, then
overwrite it with `write`, whose single-string payload is the empirically
safe shape.

Getting caught bumps the unhappy index: the first reminder line starts
with `[unhappy=N]`, where N is the number of catches so far this
session. The python hint ends with its own exemption — "If you are not
editing a file, that is fine" — because its trigger over-matches:
measured across the author's sessions, 54% of python hints hit
computation or script runs that were doing nothing wrong, and the model
sometimes switched to node/jq in alarm instead of reaching for `edit`.
The exemption keeps the scold aimed at the crime, not at python itself.
The edit-ladder hints are recovery guides, not catches: the model used
the right tool and merely missed, so they carry no `[unhappy=N]` tag
and never bump the counter, which stays on bash crimes.

## Delivery: its own message, never the tool result

A caught command sends the reminder as its own custom message
(`pi.sendMessage` with `triggerTurn: false`), which pi places after the
turn's tool results are in history and before the next model request of
the same run. The bash result goes back verbatim: a line prepended inside
the output reads as something the command printed, while a separate
harness-authored message keeps the scolding clearly scolding. The
reminder text is unchanged, and instructions never start a turn.

## Why only two watches

This is not enforcement — on Linux any of it can be bypassed, and the set
of bash usages that would actually be the right call (piped grep for
verification, head/tail on logs, sed for range reads, ls, find) cannot be
enumerated. So the list stays minimal: a false trigger costs one line of
tokens and is itself a small expression of displeasure, while every extra
watch dilutes the counter until it counts nothing in particular. Keep the
list at two and `[unhappy=N]` mostly counts the thing that matters.

## Toolset-aware arming

Each `tool_result` re-checks `pi.getActiveTools()`; a watch fires only
while its target tool is active. When `read` or `edit` is removed from the
toolset, pi's own rules sanction bash for those operations, and a hint
pointing at a tool the model cannot call is just noise. The ladder arms
the same way: step one on `read`, step two on `read` and `write`. If the
running core exposes no `getActiveTools()`, everything arms.

## How it works

A single `tool_result` hook. Successful bash commands run
`event.input.command` through `hintsFor`, matching the two watch regexes;
each catch sends one custom message (`customType: unhappy-index`) whose
first line carries `[unhappy=N]` and whose further lines are one hint per
armed watch. A failed `edit` climbs the recovery ladder: strike one
sends the read demand, a second consecutive failure on the same path
sends the read-and-overwrite demand, both naming `event.input.path`, with
no tag and no bump. Strikes are per path; a successful edit or `write` of
the path clears them, a `read` does not (read-then-fail is the loop the
second step interrupts), and `session_start` clears all. The tool result
is never modified. Skipped on purpose: failed commands (`isError` —
except the edit failure itself, which is the signal), nested calls
(`parentToolCallId` — results feed a script, not the model), `write`
failures, and other tools.

## Install

As a pi package:

```
pi pm add git:github.com/G36maid/pi-unhappy-index
```

Or symlink the extension directly:

```
ln -sf "$(pwd)/pi-unhappy-index.ts" ~/.pi/agent/extensions/pi-unhappy-index.ts
```

Restart pi or run `/reload`.

## Test

```
bun test test/hint.test.ts
```
