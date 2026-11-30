/**
 * pi-unhappy-index — a minimal pi coding agent extension.
 *
 * One crime family (shell-based file mutation), two shapes, a recovery
 * ladder, and a redemption arc:
 *
 *   cat >      → hint: Do not create or overwrite files with `cat`. Use the `write` tool.
 *   python     → hint: Do not edit files with `python`. Use the `edit` tool to edit.
 *                If you are not editing a file, that is fine.
 *   edit err   → hint: The edit failed. Use the `read` tool to read `<path>`
 *                before editing again.
 *   edit err×2 → hint: The edit failed again. Read `<path>` and overwrite it
 *                with the `write` tool.
 *   redeem     → [unhappy=N] good job. Keep it up until 0.   (once per cycle)
 *   settle     → [happy] all caught up.                      (on reaching 0)
 *
 * The crime family is pure: using the shell to mutate files that the
 * dedicated tools own — `cat >`/heredoc stands in for write, python for
 * edit. Plain `cat` reading was retired on measurement: of 223 catches in
 * the author's sessions, 49% were piped filtering (the sanctioned
 * verification loop), 40% were heredoc writes pointed at the wrong exit
 * (the hint said read), and only 11% matched the advice. Reads are not a
 * crime; mutating files badly is.
 *
 * The counter is outstanding displeasure, not a rap sheet. It rises on a
 * shell mutation and falls when the model demonstrates the dedicated
 * tool: one successful edit or write redeems one strike (the shared
 * currency — both shapes are the same crime, so one account suffices).
 * The first redemption of a cycle is acknowledged once ("good job"), the
 * 1→0 crossing is settled ("[happy] all caught up."), and further
 * redemptions are silent. It floors at zero: a clean session accrues
 * nothing, and there is no credit to farm. The tag the model sees on its
 * next catch reflects the current balance, not the session total; the
 * transcript preserves the peaks.
 *
 * The python hint states its own exemption because its trigger
 * over-matches (measured: 54% of hints hit computation or script runs
 * doing nothing wrong, sometimes alarming the model into node/jq). The
 * cat trigger is shape-specific (an output redirect before any pipe or
 * semicolon), so it needs no exemption.
 *
 * The edit recovery ladder catches the loop before it starts: a failed
 * edit means stale content, so the first demand is to read the file; a
 * second consecutive failure on the same path means edit is not working
 * for this model and file, so the demand escalates to the flat escape —
 * read it, then overwrite it with write, whose single-string payload is
 * the empirically safe shape. Strikes are per path, cleared by a
 * successful edit or write of that path — never by a read, because
 * read-then-fail is the loop the second strike interrupts.
 *
 * Delivery is context injection, not result mutation: every message is
 * sent with `pi.sendMessage(..., { triggerTurn: false })` and lands as
 * its own harness-authored message — after the turn's tool results are
 * in history, before the next model request of the same run. Tool
 * results go back verbatim; instructions never start a turn.
 *
 * Watches arm from the live toolset: each result re-checks
 * `pi.getActiveTools()`, and a hint pointing at a tool the model cannot
 * call is noise (cat-write arms on `write`, python on `edit`, the ladder
 * on `read` and `write`). If the running core exposes no
 * `getActiveTools()`, everything arms. All state is in memory: reset on
 * session start, /reload, or process restart. No command analysis
 * beyond the trigger regexes.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface Watch {
  /** The pi tool this watch routes back to; armed while it is active. */
  target: string;
  /** Matched against the bash command; a match fires the reminder. */
  trigger: RegExp;
  /** What the command was doing in the shell instead. */
  offense: string;
  /**
   * Final sentence for watches whose trigger over-matches: the python
   * regex fires on computation and script runs too (measured: 54% of
   * hints hit legitimate usage, sometimes alarming the model into
   * node/jq), so the hint states the exemption itself.
   */
  caveat?: string;
}

/**
 * One watch per mutation shape: cat with an output redirect (or heredoc
 * feeding one) stands in for write, python for edit.
 */
export const WATCHES: Watch[] = [
  {
    target: "write",
    trigger: /\bcat\b[^|;&\n]*>>?/,
    offense: "create or overwrite files with `cat`",
  },
  {
    target: "edit",
    trigger: /\bpython3?\b/,
    offense: "edit files with `python`",
    caveat: "If you are not editing a file, that is fine.",
  },
];

/** Per-tool purpose, spelled out at the end of each reminder. */
const PURPOSE: Record<string, string> = {
  write: "to write",
  edit: "to edit",
};

/**
 * The reminder lines this command deserves, in WATCHES order, from armed
 * watches only. Without `activeTools` both watches arm; with a set (even
 * empty) a watch fires only when its target is in it.
 */
export function hintsFor(command: unknown, activeTools?: Iterable<string>): string[] {
  if (typeof command !== "string") return [];
  const active = new Set(activeTools ?? WATCHES.map((w) => w.target));
  return WATCHES.filter((w) => active.has(w.target))
    .filter((w) => w.trigger.test(command))
    .map((w) => {
      const hint = `hint: Do not ${w.offense}. Use the \`${w.target}\` tool ${PURPOSE[w.target]}.`;
      return w.caveat ? `${hint} ${w.caveat}` : hint;
    });
}

/** customType for every message this extension sends. */
const CUSTOM_TYPE = "unhappy-index";

export default function (pi: ExtensionAPI) {
  /** Outstanding shell mutations — redeemed one-for-one by a successful edit or write. */
  let unhappy = 0;
  /** One "good job" per crime cycle. */
  let praised = false;
  /**
   * Consecutive failed edits per path — the recovery ladder. Strike one
   * asks for a read; strike two demands the flat overwrite. A successful
   * edit or write of the path clears it; a read does not (read, fail,
   * read, fail is exactly the loop the second strike interrupts).
   */
  let editStrikes = new Map<string, number>();

  pi.on("session_start", async () => {
    unhappy = 0;
    praised = false;
    editStrikes = new Map();
  });

  pi.on("tool_result", async (event) => {
    // only react to real calls surfaced to the model; nested results feed a script
    if ((event as { parentToolCallId?: string }).parentToolCallId) return undefined;
    // re-check per result: arming follows the live loadout
    const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : undefined;

    // crimes: successful bash that mutates files through the shell — counted
    if (event.toolName === "bash" && !event.isError) {
      const command = (event.input as Record<string, unknown> | undefined)?.command;
      const hints = hintsFor(command, activeTools);
      if (hints.length === 0) return undefined;

      unhappy += 1; // caught: one bump per command, whatever the watch count
      praised = false; // a new cycle begins
      const tag = `[unhappy=${unhappy}]`;
      const content = hints.map((text, i) => (i === 0 ? `${tag} ${text}` : text)).join("\n");
      await pi.sendMessage(
        { customType: CUSTOM_TYPE, content, display: true },
        { triggerTurn: false },
      );
      return undefined;
    }

    // edit and write: redemption on success, the recovery ladder on edit failure
    if (event.toolName === "edit" || event.toolName === "write") {
      const path = (event.input as Record<string, unknown> | undefined)?.path;
      const key = typeof path === "string" && path.length > 0 ? path : "";

      if (!event.isError) {
        if (key) editStrikes.delete(key); // success ends the ladder for this path
        if (unhappy > 0) {
          unhappy -= 1;
          let content: string;
          if (unhappy === 0) content = "[happy] all caught up.";
          else if (!praised) {
            praised = true;
            content = `[unhappy=${unhappy}] good job. Keep it up until 0.`;
          } else return undefined; // silent redemption mid-cycle
          await pi.sendMessage(
            { customType: CUSTOM_TYPE, content, display: true },
            { triggerTurn: false },
          );
        }
        return undefined;
      }

      if (event.toolName !== "edit") return undefined; // write failures are not watched

      const strikes = (editStrikes.get(key) ?? 0) + 1;
      if (key) editStrikes.set(key, strikes);
      // a hint naming a tool the model cannot call is noise
      const armed = (tool: string) => activeTools === undefined || new Set(activeTools).has(tool);
      const escalate = strikes >= 2 && armed("read") && armed("write");
      if (!escalate && !armed("read")) return undefined;
      const what = key ? `\`${key}\`` : "the file";
      const content = escalate
        ? `hint: The edit failed again. Read ${what} and overwrite it with the \`write\` tool.`
        : `hint: The edit failed. Use the \`read\` tool to read ${what} before editing again.`;
      await pi.sendMessage(
        { customType: CUSTOM_TYPE, content, display: true },
        { triggerTurn: false },
      );
      return undefined;
    }

    return undefined;
  });
}
