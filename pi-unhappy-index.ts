/**
 * pi-unhappy-index — a minimal pi coding agent extension.
 *
 * Two watches, one nudge each — plus a two-step recovery ladder at the
 * edit wall:
 *
 *   cat        → hint: Do not read files with `cat`. Use the `read` tool to read.
 *   python     → hint: Do not edit files with `python`. Use the `edit` tool to
 *                edit. If you are not editing a file, that is fine.
 *   edit err   → hint: The edit failed. Use the `read` tool to read `<path>`
 *                before editing again.
 *   edit err×2 → hint: The edit failed again. Read `<path>` and overwrite it
 *                with the `write` tool.
 *
 * The python watch is the point: when the edit tool hits a wall (exact
 * content match, stale after format/lint), the model reaches for a python
 * heredoc, edits markdown badly, stops using edit for the rest of the
 * session, and chains straight into git commit. Catching the heredoc is
 * catching the loop at its head. The edit-failure ladder catches it two
 * steps earlier: a failed edit means the model is working from stale
 * content, so the first demand is to read the file. A second consecutive
 * failure on the same path means edit is not working for this model and
 * file, so the demand escalates to the flat escape — read it, then
 * overwrite it with write, whose single-string payload is the empirically
 * safe shape. Recovery guides are not catches: the model used the right
 * tool and merely missed, so they carry no `[unhappy=N]` tag and never
 * bump the counter, which stays on bash crimes.
 *
 * That is the whole feature, and the list stays at two on purpose. It is
 * not enforcement — on Linux any of this can be bypassed, and the set of
 * bash usages that would actually make the owner happy cannot be
 * enumerated, so there is nothing precise to implement. A false trigger
 * costs one line of tokens; a missing trigger costs nothing. The only
 * output is expression: each caught command gets its reminder as its own
 * message, with an `[unhappy=N]` tag on the first line, N = catches so far
 * this session. A minimal list keeps that counter counting the thing that
 * matters.
 *
 * Delivery is context injection, not result mutation: the reminder is sent
 * with `pi.sendMessage(..., { triggerTurn: false })` and lands as its own
 * message — after the turn's tool results are in history, before the next
 * model request of the same run. The bash result goes back verbatim. A line
 * prepended inside the output reads as something the command printed; a
 * separate harness-authored message keeps the scolding clearly scolding.
 * The reminder text itself is unchanged, and instructions never start a
 * turn.
 *
 * Watches arm from the live toolset: each result re-checks
 * `pi.getActiveTools()`, and a watch only fires while its target tool is
 * active — pi's own rules sanction bash for file operations when the
 * dedicated tools are absent, and a hint pointing at a tool the model
 * cannot call is noise. The ladder arms the same way: step one on `read`,
 * step two on `read` and `write`. If the running core exposes no
 * `getActiveTools()`, everything arms. The index lives in memory: reset
 * on session start, /reload, or process restart. Strikes are per path and
 * cleared by a successful edit or write of that path — never by a read,
 * because read-then-fail is exactly the loop the second step interrupts.
 * No command analysis beyond the trigger regexes.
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
   * hints in the author's sessions hit legitimate usage, and the model
   * sometimes switched to node/jq in alarm), so the hint states the
   * exemption itself — if the command was not editing a file, that is
   * fine.
   */
  caveat?: string;
}

/** One watch per crime: cat stands in for read, python (heredoc after an edit wall) for edit. */
export const WATCHES: Watch[] = [
  {
    target: "read",
    trigger: /\bcat\b/,
    offense: "read files with `cat`",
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
  read: "to read",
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

/** customType for the reminder messages; the tag lives in the first line. */
const CUSTOM_TYPE = "unhappy-index";

export default function (pi: ExtensionAPI) {
  let unhappy = 0; // catches so far this session
  /**
   * Consecutive failed edits per path — the recovery ladder. Strike one
   * asks for a read; strike two demands the flat overwrite. A successful
   * edit or write of the path clears it; a read does not (read, fail,
   * read, fail is exactly the loop the second strike interrupts).
   */
  let editStrikes = new Map<string, number>();

  pi.on("session_start", async () => {
    unhappy = 0;
    editStrikes = new Map();
  });

  pi.on("tool_result", async (event) => {
    // only nudge real calls surfaced to the model; nested results feed a script
    if ((event as { parentToolCallId?: string }).parentToolCallId) return undefined;
    // re-check per result: arming follows the live loadout
    const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : undefined;

    // bash crimes: successful bash calls only — counted
    if (event.toolName === "bash" && !event.isError) {
      const command = (event.input as Record<string, unknown> | undefined)?.command;
      const hints = hintsFor(command, activeTools);
      if (hints.length === 0) return undefined;

      unhappy += 1; // caught: one bump per command, whatever the watch count
      const tag = `[unhappy=${unhappy}]`;
      const content = hints.map((text, i) => (i === 0 ? `${tag} ${text}` : text)).join("\n");
      // The tool result is returned untouched; the reminder travels as its own
      // message, appended after the current turn ends and before the next
      // model request of the same run. triggerTurn: false — an instruction
      // never starts a turn, and idle delivery stores without waking the
      // agent.
      await pi.sendMessage(
        { customType: CUSTOM_TYPE, content, display: true },
        { triggerTurn: false },
      );
      return undefined;
    }

    // edit failures: recovery, not a crime — never counted, never tagged.
    // Strike one means stale content; the demand is to read first. Strike
    // two on the same path means edit is not working for this model and
    // file; the demand escalates to the flat escape — read it and overwrite
    // it with write (whose single-string payload is the empirically safe
    // shape). A successful edit or write of the path ends the ladder.
    if (event.toolName === "edit" || event.toolName === "write") {
      const path = (event.input as Record<string, unknown> | undefined)?.path;
      const key = typeof path === "string" && path.length > 0 ? path : "";
      if (!event.isError) {
        if (key) editStrikes.delete(key); // success ends the ladder for this path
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
