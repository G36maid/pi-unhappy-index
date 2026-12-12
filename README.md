# pi-unhappy-index

A minimal pi coding agent extension. One crime family — using the shell
to mutate files the dedicated tools own — plus a recovery ladder and a
redemption arc:

```
hint: Do not create or overwrite files with `cat`. Use the `write` tool to write.
hint: Do not edit files with `python`. Use the `edit` tool to edit. If you are not editing a file, that is fine.
hint: The edit failed. Use the `read` tool to read `<path>` before editing again.
hint: The edit failed again. Read `<path>` and overwrite it with the `write` tool.
[unhappy=N] good job. Keep it up until 0.
[happy] all caught up.
```

The crime family is pure: `cat >`/heredoc stands in for write, python for
edit. Plain `cat` reading was retired on measurement: across 223 catches
in the author's sessions, 49% were piped filtering (the sanctioned
verification loop), 40% were heredoc writes the old hint answered with the
wrong tool, and only 11% matched the advice. Reads are not a crime;
mutating files badly is.

## The counter is outstanding displeasure, not a rap sheet

Getting caught raises the balance and sends the reminder with an
`[unhappy=N]` tag, N = outstanding shell mutations. A successful edit or
write redeems one strike — both shapes are the same crime, so one account
suffices. The first redemption of a cycle is acknowledged once
("good job, keep it up until 0"), the 1→0 crossing is settled
("[happy] all caught up."), further redemptions are silent, and the
balance floors at zero: clean sessions accrue nothing and there is no
credit to farm. The model sees the current balance on its next catch,
not the session total; the transcript preserves the peaks.

The python hint ends with its own exemption — "If you are not editing a
file, that is fine" — because its trigger over-matches: measured across
the author's sessions, 54% of python hints hit computation or script
runs that were doing nothing wrong, and the model sometimes switched to
node/jq in alarm instead of reaching for `edit`. The cat trigger is
shape-specific (an output redirect before any pipe or semicolon), so it
needs no exemption.

## The edit recovery ladder

The ladder ships as a separate extension, `edit-recovery-ladder.ts`, so
the two mechanisms can be enabled and measured independently via
`pi config`.

A failed edit means the model is working from stale content, so the
first demand is to read the file. A second consecutive failure on the
same path means edit is not working for this model and file, so the
demand escalates to the flat escape — read it, then overwrite it with
`write`, whose single-string payload is the empirically safe shape.
Strikes are per path; a successful edit or `write` of the path clears
them, a `read` does not (read-then-fail is the loop the second step
interrupts). Ladder hints are recovery guides, not catches: no tag, no
bump.

## Delivery: its own message, never the tool result

Every message is sent with `pi.sendMessage` and `triggerTurn: false`,
which pi places after the turn's tool results are in history and before
the next model request of the same run. Tool results go back verbatim: a
line prepended inside the output reads as something the command printed,
while a separate harness-authored message keeps the scolding — and the
praise — clearly authored. Instructions never start a turn.

## Why only two watches

This is not enforcement — on Linux any of it can be bypassed, and the
set of bash usages that would actually be the right call cannot be
enumerated. So the list stays minimal: a false trigger costs one line of
tokens, while every extra watch dilutes the counter until it counts
nothing in particular. Keep the list at two and `[unhappy=N]` counts
exactly the thing that matters: shell mutations not yet corrected.

## Toolset-aware arming

Each `tool_result` re-checks `pi.getActiveTools()`; a watch fires only
while its target tool is active — a hint pointing at a tool the model
cannot call is noise. cat-write arms on `write`, python on `edit`, the
ladder on `read` and `write`. If the running core exposes no
`getActiveTools()`, everything arms.

## How it works

Each extension registers its own `tool_result` hook. In
pi-unhappy-index, successful bash commands run `event.input.command`
through `hintsFor`; each catch bumps the balance, re-arms the praise
cycle, and sends one message whose first line carries `[unhappy=N]`. A
successful `edit` or `write` (top-level, with the account above zero)
redeems a strike and settles or acknowledges it. In
edit-recovery-ladder, a failed `edit` climbs the recovery ladder and a
successful `edit` or `write` of the path clears its strikes. All state
is in memory: reset on `session_start`, `/reload`, or process restart.
Skipped on purpose:
failed commands (`isError` — except the edit failure itself, which is
the signal), nested calls (`parentToolCallId` — results feed a script,
not the model), `write` failures, and reads of every kind.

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
