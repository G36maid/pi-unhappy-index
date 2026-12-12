/**
 * pi-edit-recovery-ladder — a minimal pi coding agent extension.
 *
 * A two-step recovery ladder for failed edits:
 *
 *   edit err   → hint: The edit failed. Use the `read` tool to read `<path>`
 *                before editing again.
 *   edit err×2 → hint: The edit failed again. Read `<path>` and overwrite it
 *                with the `write` tool.
 *
 * A failed edit means the model is working from stale content, so the
 * first demand is to read the file. A second consecutive failure on the
 * same path means edit is not working for this model and file, so the
 * demand escalates to the flat escape — read it, then overwrite it with
 * write, whose single-string payload is the empirically safe shape
 * (measured in the author's GLM sessions: 1,449 `write` calls, 0
 * validation failures, against 100 on nested `edits[]`).
 *
 * Strikes are per path; a successful edit or `write` of the path clears
 * them — never a read, because read-then-fail is the loop the second
 * strike interrupts. `session_start` clears all.
 *
 * The ladder is a recovery guide, not a catch: no counter, no tag, never
 * a bump. Recovery hints name only tools that are active — each result
 * re-checks `pi.getActiveTools()`, and a hint pointing at a tool the
 * model cannot call is noise. If the running core exposes no
 * `getActiveTools()`, everything arms. All state is in memory: reset on
 * session start, /reload, or process restart.
 *
 * This extension was split out of pi-unhappy-index so the two mechanisms
 * can be enabled and measured independently.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** customType for every message this extension sends. */
const CUSTOM_TYPE = "edit-recovery-ladder";

export default function (pi: ExtensionAPI) {
  /**
   * Consecutive failed edits per path — the recovery ladder. Strike one
   * asks for a read; strike two demands the flat overwrite. A successful
   * edit or write of the path clears it; a read does not (read, fail,
   * read, fail is exactly the loop the second strike interrupts).
   */
  let editStrikes = new Map<string, number>();

  pi.on("session_start", async () => {
    editStrikes = new Map();
  });

  pi.on("tool_result", async (event) => {
    // only react to real calls surfaced to the model; nested results feed a script
    if ((event as { parentToolCallId?: string }).parentToolCallId) return undefined;

    // a successful edit or write of the path ends the ladder for it;
    // write failures are not watched
    if (event.toolName === "edit" || event.toolName === "write") {
      if (event.isError) {
        if (event.toolName !== "edit") return undefined; // fall through to the ladder
      } else {
        const path = (event.input as Record<string, unknown> | undefined)?.path;
        if (typeof path === "string" && path.length > 0) editStrikes.delete(path);
        return undefined;
      }
    } else {
      return undefined; // the ladder watches edit results only
    }

    // re-check per result: arming follows the live loadout
    const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : undefined;
    const armed = (tool: string) => activeTools === undefined || new Set(activeTools).has(tool);

    const path = (event.input as Record<string, unknown> | undefined)?.path;
    const key = typeof path === "string" && path.length > 0 ? path : "";
    const strikes = (editStrikes.get(key) ?? 0) + 1;
    if (key) editStrikes.set(key, strikes);

    // a hint naming a tool the model cannot call is noise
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
  });
}
