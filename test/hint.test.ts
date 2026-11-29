import { describe, expect, test } from "bun:test";
import { default as unhappyIndex, WATCHES, hintsFor } from "../pi-unhappy-index";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

describe("hintsFor", () => {
  test("cat fires only the read hint", () => {
    for (const cmd of ["cat /etc/hostname", "echo hi | cat", "cat > out.md <<'EOF'\nbody\nEOF"]) {
      const hints = hintsFor(cmd);
      expect(hints).toHaveLength(1);
      expect(hints[0]).toBe("hint: Do not read files with `cat`. Use the `read` tool to read.");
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
    expect(hintsFor("cat x")[0]).not.toContain("fine");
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
    const hints = hintsFor("cat config.yaml && python3 fix.py");
    expect(hints).toHaveLength(2);
    expect(hints[0]).toContain("`read` tool to read");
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
    expect(hintsFor("cat x")).toHaveLength(1);
    expect(hintsFor("python3 x")).toHaveLength(1);
  });

  test("an empty active set arms nothing", () => {
    expect(hintsFor("cat x", [])).toEqual([]);
    expect(hintsFor("python3 x", [])).toEqual([]);
  });

  test("a watch fires only while its target tool is active", () => {
    expect(hintsFor("cat x", ["read", "bash"])).toHaveLength(1);
    expect(hintsFor("cat x", ["bash"])).toEqual([]); // read absent: bash is sanctioned
    expect(hintsFor("python3 x", ["read", "bash"])).toEqual([]); // edit absent
    expect(hintsFor("python3 x", ["edit", "bash"])).toHaveLength(1);
  });
});

describe("WATCHES", () => {
  test("exactly two watches: cat -> read, python -> edit", () => {
    expect(WATCHES).toHaveLength(2);
    expect(WATCHES.map((w) => w.target)).toEqual(["read", "edit"]);
    expect(WATCHES[0].trigger.test("cat x")).toBe(true);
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
function load(active: string[] = ["read", "edit", "bash"]): {
  handlers: Map<string, Handler>;
  setActive: (tools: string[]) => void;
  sent: SentMessage[];
  sendOptions: unknown[];
} {
  const handlers = new Map<string, Handler>();
  const sent: SentMessage[] = [];
  const sendOptions: unknown[] = [];
  let current = active;
  unhappyIndex({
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

const baseEvent = (command?: string, extra: Partial<ToolResultEvent> = {}): ToolResultEvent => ({
  toolName: "bash",
  content: [{ type: "text", text: "file contents" }],
  ...(command !== undefined ? { input: { command } } : {}),
  ...extra,
});

describe("unhappy index", () => {
  test("increments per caught command; the reminder is its own message, the tool result untouched", async () => {
    const { handlers, sent, sendOptions } = load();
    const onToolResult = handlers.get("tool_result")!;

    const event = baseEvent("cat /etc/hostname");
    expect(await onToolResult(event)).toBeUndefined(); // no result modification
    expect(event.content).toEqual([{ type: "text", text: "file contents" }]); // verbatim

    expect(sent).toHaveLength(1);
    expect(sent[0].customType).toBe("unhappy-index");
    expect(sent[0].content).toBe("[unhappy=1] hint: Do not read files with `cat`. Use the `read` tool to read.");
    expect(sendOptions[0]).toEqual({ triggerTurn: false }); // instructions never start a turn

    await onToolResult(baseEvent("python3 fix.py"));
    expect(sent[1].content).toContain("[unhappy=2]");
    expect(sent[1].content).toContain("`edit` tool to edit");
  });

  test("a command matching both watches counts as one catch, one message, tag on the first line", async () => {
    const { handlers, sent } = load();
    await handlers.get("tool_result")!(baseEvent("cat config.yaml && python3 fix.py"));

    expect(sent).toHaveLength(1);
    const lines = sent[0].content.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("[unhappy=1]");
    expect(lines[0]).toContain("`read` tool to read");
    expect(lines[1]).not.toContain("[unhappy=");
    expect(lines[1]).toContain("`edit` tool to edit");
  });

  test("clean commands do not bump the index", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    expect(await onToolResult(baseEvent("echo hello"))).toBeUndefined();
    expect(await onToolResult(baseEvent("git status -sb"))).toBeUndefined();
    expect(await onToolResult(baseEvent("rg pattern src/"))).toBeUndefined();
    expect(sent).toEqual([]);

    await onToolResult(baseEvent("cat /etc/hostname"));
    expect(sent[0].content).toContain("[unhappy=1]"); // still the first catch
  });

  test("skips errors, nested calls, and non-bash without bumping", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    expect(await onToolResult(baseEvent("cat x", { isError: true }))).toBeUndefined();
    expect(await onToolResult(baseEvent("cat x", { parentToolCallId: "call_1/0" }))).toBeUndefined();
    expect(await onToolResult(baseEvent("cat x", { toolName: "read" }))).toBeUndefined();
    expect(sent).toEqual([]);

    await onToolResult(baseEvent("cat y"));
    expect(sent[0].content).toContain("[unhappy=1]");
  });

  test("arming follows the live loadout between calls", async () => {
    const { handlers, setActive, sent } = load(["read", "edit", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(
      baseEvent("python3 - <<'EOF'\nopen('f','w').write('x')\nEOF"),
    );
    expect(sent[0].content).toContain("[unhappy=1]");

    setActive(["read", "bash"]); // edit tool gone: python heredoc is sanctioned now
    expect(await onToolResult(baseEvent("python3 - <<'EOF'\nprint(1)\nEOF"))).toBeUndefined();
    expect(sent).toHaveLength(1);

    await onToolResult(baseEvent("cat /etc/hostname"));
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

    await onToolResult(baseEvent("cat x"));
    await onSessionStart(baseEvent());

    await onToolResult(baseEvent("cat y"));
    expect(sent[1].content).toContain("[unhappy=1]");
  });

  test("each load starts a fresh index", async () => {
    const firstRun = load();
    await firstRun.handlers.get("tool_result")!(baseEvent("cat x"));
    await firstRun.handlers.get("tool_result")!(baseEvent("cat y"));

    const secondRun = load(); // a /reload gives a new module instance
    await secondRun.handlers.get("tool_result")!(baseEvent("cat z"));
    expect(secondRun.sent[0].content).toContain("[unhappy=1]");
  });
});

// --- edit failures: recovery nudge, not a catch ---

describe("edit failure nudge", () => {
  const editFail = (input?: Record<string, unknown>, extra: Partial<ToolResultEvent> = {}): ToolResultEvent => ({
    toolName: "edit",
    isError: true,
    content: [{ type: "text", text: "oldText not found" }],
    ...(input !== undefined ? { input } : {}),
    ...extra,
  });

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

  test("successful edits and other tools' errors do not fire", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    await onToolResult(editFail(undefined, { isError: false, toolName: "edit" }));
    await onToolResult(editFail(undefined, { toolName: "write" })); // another tool's error
    expect(sent).toEqual([]);
  });

  test("the nudge never bumps the index", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] })); // model ignored it and missed again
    await onToolResult(editFail({ path: "b.ts", edits: [] }));

    await onToolResult(baseEvent("cat /etc/hostname")); // first bash crime
    expect(sent).toHaveLength(4);
    expect(sent[3].content).toContain("[unhappy=1]"); // still the first catch
  });

  test("skips nested edit calls", async () => {
    const { handlers, sent } = load();
    const onToolResult = handlers.get("tool_result")!;
    await onToolResult(editFail({ path: "a.ts", edits: [] }, { parentToolCallId: "call_1/0" }));
    expect(sent).toEqual([]);
  });

  test("arms only while the read tool is active", async () => {
    const { handlers, setActive, sent } = load(["edit", "bash"]); // read absent
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent).toEqual([]); // pointing at a tool the model cannot call is noise

    setActive(["read", "edit", "bash"]);
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent).toHaveLength(1);
  });

  test("a missing getActiveTools arms the nudge", async () => {
    const handlers = new Map<string, Handler>();
    const sent: SentMessage[] = [];
    unhappyIndex({
      on: (name: string, handler: Handler) => handlers.set(name, handler),
      sendMessage: (message: SentMessage) => void sent.push(message),
    } as unknown as ExtensionAPI);
    await handlers.get("tool_result")!(editFail({ path: "a.ts", edits: [] }));
    expect(sent).toHaveLength(1);
  });

  // --- the recovery ladder: strike two demands the flat overwrite ---

  test("a second consecutive failure on the same path escalates to read-and-write", async () => {
    const { handlers, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[0].content).toBe(
      "hint: The edit failed. Use the `read` tool to read `a.ts` before editing again.",
    );

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toBe(
      "hint: The edit failed again. Read `a.ts` and overwrite it with the `write` tool.",
    );
    expect(sent[1].content).not.toContain("[unhappy="); // still a recovery guide, not a catch
  });

  test("strikes are per path", async () => {
    const { handlers, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] })); // a.ts strike 1
    await onToolResult(editFail({ path: "b.ts", edits: [] })); // b.ts strike 1
    expect(sent[1].content).toContain("before editing again");

    await onToolResult(editFail({ path: "a.ts", edits: [] })); // a.ts strike 2
    expect(sent[2].content).toContain("overwrite it with the `write` tool");
  });

  test("a successful edit resets the ladder for that path", async () => {
    const { handlers, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toContain("overwrite it");

    await onToolResult(editFail({ path: "a.ts", edits: [] }, { isError: false })); // success
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("before editing again"); // back to strike one
  });

  test("a successful write on the path also resets the ladder", async () => {
    const { handlers, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));

    const written = editFail({ path: "a.ts", content: "x" }, { toolName: "write", isError: false });
    await onToolResult(written); // the escape worked: battle over

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("before editing again");
  });

  test("a read between failures does not reset the ladder", async () => {
    const { handlers, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(
      editFail({ path: "a.ts" }, { toolName: "read", isError: false }),
    ); // model read the file, then missed again
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toContain("overwrite it with the `write` tool"); // read is not a reset
  });

  test("escalation needs the write tool armed", async () => {
    const { handlers, sent } = load(["read", "edit", "bash"]); // no write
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
    const { handlers, sent } = load(["read", "edit", "write", "bash"]);
    const onToolResult = handlers.get("tool_result")!;

    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[1].content).toContain("overwrite it");

    await handlers.get("session_start")!(editFail(undefined));
    await onToolResult(editFail({ path: "a.ts", edits: [] }));
    expect(sent[2].content).toContain("before editing again"); // fresh ladder
  });
});
