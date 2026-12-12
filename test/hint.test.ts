import { describe, expect, test } from "bun:test";
import { default as unhappyIndex, WATCHES, hintsFor } from "../pi-unhappy-index";
import { default as editRecoveryLadder } from "../edit-recovery-ladder";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

describe("hintsFor", () => {
  test("cat with an output redirect fires only the write hint", () => {
    for (const cmd of [
      "cat > out.md <<'EOF'\nbody\nEOF",
      "cat >> log.txt",
      "cat <<'EOF' > /tmp/x\nhi\nEOF",
      "cat -n src/a.ts > /tmp/b.ts",
    ]) {
      const hints = hintsFor(cmd);
      expect(hints).toHaveLength(1);
      expect(hints[0]).toBe("hint: Do not create or overwrite files with `cat`. Use the `write` tool to write.");
    }
  });

  test("cat reading or piping fires nothing — reads are not a crime", () => {
    for (const cmd of [
      "cat /etc/hostname",
      "echo hi | cat",
      "cat x | grep y",
      "cat -A file",
      "cat <<'EOF' | grep x\nbody\nEOF", // heredoc to stdout, piped away
    ]) {
      expect(hintsFor(cmd)).toEqual([]);
    }
  });

  test("python fires only the edit hint, in any common spelling", () => {
    for (const cmd of [
      "python3 -c 'print(1)'",
      "python - <<'EOF'\nprint(1)\nEOF",
      "/usr/bin/python3 script.py",
      "python3.11 -m venv .venv",
    ]) {
      const hints = hintsFor(cmd);
      expect(hints).toHaveLength(1);
      expect(hints[0]).toBe(
        "hint: Do not edit files with `python`. Use the `edit` tool to edit. If you are not editing a file, that is fine.",
      );
    }
  });

  test("cat carries no caveat — only the python hint states its own exemption", () => {
    expect(hintsFor("cat > x")[0]).not.toContain("fine");
    expect(hintsFor("python3 x")[0]).toContain("If you are not editing a file, that is fine.");
  });

  test("nothing else is watched — grep, find, ls, head/tail, sed -i are the happy path", () => {
    for (const cmd of [
      "grep -rn TODO src",
      "rg pattern src/",
      "ps aux | grep node",
      "find src -name '*.ts'",
      "ls -la",
      "head -50 log.txt",
      "tail -n 20 app.log",
      "sed -i 's/a/b/' f",
      "echo x | tee out.txt",
    ]) {
      expect(hintsFor(cmd)).toEqual([]);
    }
  });

  test("a command matching both watches gets one hint per watch", () => {
    const hints = hintsFor("cat > config.yaml && python3 fix.py");
    expect(hints).toHaveLength(2);
    expect(hints[0]).toContain("`write` tool to write");
    expect(hints[1]).toContain("`edit` tool to edit");
  });

  test("does not fire on word fragments", () => {
    expect(hintsFor("echo category")).toEqual([]);
    expect(hintsFor("concat a b")).toEqual([]);
    expect(hintsFor("borg backup /srv")).toEqual([]);
    expect(hintsFor("npm run build")).toEqual([]);
    expect(hintsFor("git commit -m 'x'")).toEqual([]);
  });

  test("non-string input is safe", () => {
    expect(hintsFor(undefined)).toEqual([]);
    expect(hintsFor(42)).toEqual([]);
  });
});

describe("arming from the active toolset", () => {
  test("without an active set, both watches arm (standalone use)", () => {
    expect(hintsFor("cat > x")).toHaveLength(1);
    expect(hintsFor("python3 x")).toHaveLength(1);
  });

  test("an empty active set arms nothing", () => {
    expect(hintsFor("cat > x", [])).toEqual([]);
    expect(hintsFor("python3 x", [])).toEqual([]);
  });

  test("a watch fires only while its target tool is active", () => {
    expect(hintsFor("cat > x", ["write", "bash"])).toHaveLength(1);
    expect(hintsFor("cat > x", ["bash"])).toEqual([]); // write absent
    expect(hintsFor("python3 x", ["edit", "bash"])).toHaveLength(1);
    expect(hintsFor("python3 x", ["read", "bash"])).toEqual([]); // edit absent
  });
});

describe("WATCHES", () => {
  test("exactly two watches: cat-write -> write, python -> edit", () => {
    expect(WATCHES).toHaveLength(2);
    expect(WATCHES.map((w) => w.target)).toEqual(["write", "edit"]);
    expect(WATCHES[0].trigger.test("cat > x")).toBe(true);
    expect(WATCHES[0].trigger.test("cat x")).toBe(false);
    expect(WATCHES[1].trigger.test("python3 x")).toBe(true);
  });
});

// --- hook behavior: unhappy index ---

type ToolResultEvent = {
  toolName: string;
  isError?: boolean;
  parentToolCallId?: string;
  input?: Record<string, unknown>;
  content: { type: string; text: string }[];
  structuredContent?: unknown;
};

type Handler = (event: ToolResultEvent, ctx?: unknown) => Promise<undefined>;

type SentMessage = { customType: string; content: string; display: boolean };

/**
 * Load the extension against a fake pi and return its registered handlers,
 * a loadout setter, and every message the extension sent.
 */
function load(
  active: string[] = ["read", "edit", "write", "bash"],
  factory: (pi: ExtensionAPI) => void = unhappyIndex,
): {
  handlers: Map<string, Handler>;
  setActive: (tools: string[]) => void;
  sent: SentMessage[];
  sendOptions: unknown[];
} {
  const handlers = new Map<string, Handler>();
  const sent: SentMessage[] = [];
  const sendOptions: unknown[] = [];
  let current = active;
  factory({
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    getActiveTools: () => current,
    sendMessage: (message: SentMessage, options?: unknown) => {
      sent.push(message);
      sendOptions.push(options);
    },
  } as unknown as ExtensionAPI);
  return {
    handlers,
    setActive: (tools: string[]) => void (current = tools),
    sent,
    sendOptions,
  };
}

/** Load the edit-recovery-ladder extension in isolation. */
const ladderLoad = (active: string[] = ["read", "edit", "write", "bash"]) =>
  load(active, editRecoveryLadder);

const baseEvent = (command?: string, extra: Partial<ToolResultEvent> = {}): ToolResultEvent => ({
  toolName: "bash",
  content: [{ type: "text", text: "file contents" }],
  ...(command !== undefined ? { input: { command } } : {}),
  ...extra,
});

const editEvent = (
  input?: Record<string, unknown>,
  extra: Partial<ToolResultEvent> = {},
): ToolResultEvent => ({
  toolName: "edit",
  content: [{ type: "text", text: "oldText not found" }],
  ...(input !== undefined ? { input } : {}),
  ...extra,
});

describe("unhappy index", () => {
  test("increments per caught command; the reminder is its own message, the tool result untouched", async () => {
    const { handlers, sent, sendOptions } = load();
    const onToolResult = handlers.get("tool_result")!;

    const event = baseEvent("cat > out.md");
    expect(await onToolResult(event)).toBeUndefined(); // no result modification
    expect(event.content).toEqual([{ type: "text", text: "file contents" }]); // verbatim

    expect(sent).toHaveLength(1);
    expect(sent[0].customType).toBe("unhappy-index");
    expect(sent[0].content).toBe(
      "[unhappy=1] hint: Do not create or overwrite files with `cat`. Use the `write` tool to write.",
    );
    expect(sendOptions[0]).toEqual({ triggerTurn: false }); // instructions never start a turn

    await onToolResult(baseEvent("python3 fix.py"));
    expect(sent[1].content).toContain("[unhappy=2]");
    expect(sent[1].content).toContain("`edit` tool to edit");
  });

  test("a command matching both watches counts as one catch, one message, tag on the first line", async () => {
    const { handlers, sent } = load();
    await handlers.get("tool_result")!(baseEvent("cat > config.yaml && python3 fix.py"));

    expect(sent).toHaveLength(1);
    const lines = sent[0].content.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[unhappy=1]");
    expect(lines[0]).toContain("`write` tool to write");
    expect(lines[1]).not.toContain("[unhappy=");
    expect(lines[1]).toContain("`edit` tool to edit");
  });

  test("clean commands do not bump the index — including plain cat reads", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    expect(await onToolResult(baseEvent("echo hello"))).toBeUndefined();
    expect(await onToolResult(baseEvent("cat /etc/hostname"))).toBeUndefined();
    expect(await onToolResult(baseEvent("cat x | grep y"))).toBeUndefined();
    expect(await onToolResult(baseEvent("git status -sb"))).toBeUndefined();
    expect(sent).toEqual([]);

    await onToolResult(baseEvent("python3 fix.py"));
    expect(sent[0].content).toContain("[unhappy=1]"); // still the first catch
  });

  test("skips errors, nested calls, and non-bash without bumping", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    expect(await onToolResult(baseEvent("cat > x", { isError: true }))).toBeUndefined();
    expect(await onToolResult(baseEvent("cat > x", { parentToolCallId: "call_1/0" }))).toBeUndefined();
    expect(await onToolResult(baseEvent("cat > x", { toolName: "read" }))).toBeUndefined();
    expect(sent).toEqual([]);

    await onToolResult(baseEvent("cat > y"));
    expect(sent[0].content).toContain("[unhappy=1]");
  });

  test("arming follows the live loadout between calls", async () => {
    const { handlers, setActive, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(baseEvent("python3 - <<'EOF'\nopen('f','w').write('x')\nEOF"));
    expect(sent[0].content).toContain("[unhappy=1]");

    setActive(["read", "bash"]); // edit tool gone: python heredoc is sanctioned now
    expect(await onToolResult(baseEvent("python3 - <<'EOF'\nprint(1)\nEOF"))).toBeUndefined();
    expect(sent).toHaveLength(1);

    setActive(["write", "bash"]); // write armed again: cat-write re-arms
    await onToolResult(baseEvent("cat > /etc/hostname"));
    expect(sent[1].content).toContain("[unhappy=2]");
  });

  test("a missing getActiveTools arms everything", async () => {
    const handlers = new Map<string, Handler>();
    const sent: SentMessage[] = [];
    unhappyIndex({
      on: (name: string, handler: Handler) => handlers.set(name, handler),
      sendMessage: (message: SentMessage) => void sent.push(message),
    } as unknown as ExtensionAPI);
    await handlers.get("tool_result")!(baseEvent("python3 x"));
    expect(sent[0].content).toContain("[unhappy=1]");
  });

  test("session_start resets the index", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    const onSessionStart = handlers.get("session_start")!;

    await onToolResult(baseEvent("python3 x"));
    await onSessionStart(baseEvent());

    await onToolResult(baseEvent("cat > y"));
    expect(sent[1].content).toContain("[unhappy=1]");
  });

  test("each load starts a fresh index", async () => {
    const firstRun = load();
    await firstRun.handlers.get("tool_result")!(baseEvent("python3 x"));
    await firstRun.handlers.get("tool_result")!(baseEvent("cat > y"));

    const secondRun = load(); // a /reload gives a new module instance
    await secondRun.handlers.get("tool_result")!(baseEvent("cat > z"));
    expect(secondRun.sent[0].content).toContain("[unhappy=1]");
  });
});

// --- redemption: the account settles ---

describe("redemption arc", () => {
  test("a single strike is settled directly — no good job, straight to happy", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(baseEvent("python3 fix.py")); // +1
    expect(sent[0].content).toContain("[unhappy=1]");

    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false })); // redeem
    expect(sent[1].content).toBe("[happy] all caught up.");

    await onToolResult(baseEvent("cat > z")); // the account truly reset
    expect(sent[2].content).toContain("[unhappy=1]");
  });

  test("multiple strikes: good job once, then silent, then happy at zero", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(baseEvent("python3 x")); // 1
    await onToolResult(baseEvent("cat > y")); // 2

    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false })); // 2→1
    expect(sent[2].content).toBe("[unhappy=1] good job. Keep it up until 0.");

    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false })); // 1→0
    expect(sent[3].content).toBe("[happy] all caught up.");

    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false })); // floor: silent
    expect(sent).toHaveLength(4);
  });

  test("a successful write also redeems — both crimes share one currency", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(baseEvent("cat > out.md")); // +1
    const write = editEvent({ path: "out.md", content: "x" }, { toolName: "write", isError: false });
    await onToolResult(write);
    expect(sent[1].content).toBe("[happy] all caught up.");
  });

  test("clean sessions accrue nothing — successes with no debt are silent", async () => {
    const { handlers, sent } = load();
    await handlers.get("tool_result")!(editEvent({ path: "a.ts", edits: [] }, { isError: false }));
    await handlers.get("tool_result")!(editEvent({ path: "b.ts", edits: [] }, { isError: false }));
    expect(sent).toEqual([]);
  });

  test("nested successes do not redeem — they feed a script, not the model", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(baseEvent("python3 x")); // +1
    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false, parentToolCallId: "call_1/0" }));
    expect(sent).toHaveLength(1); // no redemption message

    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false }));
    expect(sent[1].content).toBe("[happy] all caught up.");
  });

  test("a new crime re-arms the good-job cycle", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(baseEvent("python3 x")); // 1
    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false })); // happy
    await onToolResult(baseEvent("python3 x")); // 1 again, praised reset
    await onToolResult(baseEvent("python3 y")); // 2
    await onToolResult(editEvent({ path: "a.ts", edits: [] }, { isError: false })); // 2→1
    expect(sent[4].content).toBe("[unhappy=1] good job. Keep it up until 0.");
  });
});

// --- edit failures: recovery ladder ---

describe("edit failure nudge", () => {
  const editFail = (input?: Record<string, unknown>, extra: Partial<ToolResultEvent> = {}): ToolResultEvent =>
    editEvent(input, { isError: true, ...extra });
  const load = (active?: string[]) => ladderLoad(active);

  test("a failed edit demands the read, names the path, and carries no tag", async () => {
    const { handlers, sent } = load();
    await handlers.get("tool_result")!(editFail({ path: "src/app.ts", edits: [] }));

    expect(sent).toHaveLength(1);
    expect(sent[0].content).toBe(
      "hint: The edit failed. Use the `read` tool to read `src/app.ts` before editing again.",
    );
    expect(sent[0].content).not.toContain("[unhappy=");
  });

  test("missing or non-string path still names the file generically", async () => {
    const { handlers, sent } = load();
    await handlers.get("tool_result")!(editFail({ edits: [] }));
    await handlers.get("tool_result")!(editFail({ path: 42, edits: [] }));
    await handlers.get("tool_result")!(editFail({ path: "", edits: [] }));

    for (const message of sent) {
      expect(message.content).toBe(
        "hint: The edit failed. Use the `read` tool to read the file before editing again.",
      );
    }
    expect(sent).toHaveLength(3);
  });

  test("successful edits and other tools' errors do not fire hints", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    await onToolResult(editFail(undefined, { isError: false, toolName: "edit" }));
    await onToolResult(editFail(undefined, { toolName: "write" })); // another tool's error
    expect(sent).toEqual([]);
  });

  test("the ladder never bumps the index", async () => {
    // both extensions together, as they ship by default
    const byName = new Map<string, Handler[]>();
    const sent: SentMessage[] = [];
    const api = {
      on: (name: string, handler: Handler) => {
        const list = byName.get(name) ?? [];
        list.push(handler);
        byName.set(name, list);
      },
      getActiveTools: () => ["read", "edit", "write", "bash"],
      sendMessage: (message: SentMessage) => {
        sent.push(message);
      },
    } as unknown as ExtensionAPI;
    unhappyIndex(api);
    editRecoveryLadder(api);
    const onToolResult = async (event: ToolResultEvent) => {
      for (const handler of byName.get("tool_result") ?? []) await handler(event);
    };

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "b.ts", edits: [] }));

    await onToolResult(baseEvent("cat > /tmp/z")); // first crime
    expect(sent).toHaveLength(4);
    expect(sent[3].content).toContain("[unhappy=1]"); // the catch, tagged
    expect(sent[3].content).not.toContain("before editing again"); // ladder messages carry no tag
  });

  test("a second consecutive failure on the same path escalates to read-and-overwrite", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[0].content).toBe(
      "hint: The edit failed. Use the `read` tool to read `a.ts` before editing again.",
    );

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toBe(
      "hint: The edit failed again. Read `a.ts` and overwrite it with the `write` tool.",
    );
    expect(sent[1].content).not.toContain("[unhappy=");
  });

  test("strikes are per path", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "b.ts", edits: [] }));
    expect(sent[1].content).toContain("before editing again");

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("overwrite it with the `write` tool");
  });

  test("a successful edit resets the ladder for that path", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toContain("overwrite it");

    await onToolResult(editFail({ path: "a.ts", edits: [] }, { isError: false }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("before editing again"); // back to strike one
  });

  test("a successful write on the path also resets the ladder", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));

    const written = editFail({ path: "a.ts", content: "x" }, { toolName: "write", isError: false });
    await onToolResult(written);

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("before editing again");
  });

  test("a read between failures does not reset the ladder", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts" }, { toolName: "read", isError: false }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toContain("overwrite it with the `write` tool"); // read is not a reset
  });

  test("escalation needs the write tool armed", async () => {
    const { handlers, setActive, sent } = load(["read", "edit", "bash"]); // no write
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent).toHaveLength(2);
    for (const message of sent) {
      expect(message.content).toContain("before editing again"); // both stay at strike one
    }
  });

  test("escalation needs the read tool armed too", async () => {
    const { handlers, sent } = load(["edit", "write", "bash"]); // no read
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent).toEqual([]); // tier one cannot fire either: read absent
  });

  test("session_start clears the ladder", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toContain("overwrite it");

    await handlers.get("session_start")!(editFail(undefined));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("before editing again"); // fresh ladder
  });
});
