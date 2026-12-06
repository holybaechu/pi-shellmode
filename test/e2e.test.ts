// Drives a real Pi session (faux model, real bash) with the extension loaded from its file path.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, getShellConfig } from "@earendil-works/pi-coding-agent";
import { openSession, probeTool, type ShellResult, type TestSession } from "./session.ts";

const EXTENSION = fileURLToPath(new URL("../src/index.ts", import.meta.url));

interface ToolCallRecord {
	toolName: string;
	toolCallId: string;
	parentToolCallId: string | undefined;
}

let testSession: TestSession;
let cwd: string;
let bashDescription: string | undefined;
const toolCalls: ToolCallRecord[] = [];

/** The test's own extension: records every tool_call and blocks `tool probe --s blocked`. */
function hooks(pi: ExtensionAPI) {
	pi.on("tool_call", (event) => {
		toolCalls.push({ toolName: event.toolName, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId });
		if (event.toolName === "probe" && (event.input as { s?: unknown }).s === "blocked") {
			return { block: true, reason: "probe --s blocked is off limits" };
		}
		return undefined;
	});
}

before(async () => {
	testSession = await openSession({
		extensionPaths: [EXTENSION],
		extensionFactories: [hooks, probeTool],
		// Pi's default tools and the other excluded built-ins, so excluding them is actually exercised. An allowlist would
		// unregister probe.
		tools: ["+ls", "+grep", "+find"],
	});
	cwd = testSession.cwd;
});

after(async () => {
	await testSession?.dispose();
});

/** Has the faux model issue one bash call, and returns that call's result. */
async function bash(command: string): Promise<ShellResult> {
	const result = await testSession.bash(command);
	bashDescription = result.declared.get("bash")?.description;
	return result;
}

async function waitForFile(path: string, timeoutMs: number): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (existsSync(path)) {
			const text = await readFile(path, "utf8");
			if (text.trim() !== "") return text;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`${path} did not appear within ${timeoutMs}ms`);
}

test("the default export declares bash alone, while the other tools stay active", async () => {
	const { declared } = await bash("true");
	assert.deepEqual([...declared.keys()], ["bash"]);
	assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "edit", "find", "grep", "ls", "probe", "read", "write"]);
});

test("tool output pipes into ordinary commands", async () => {
	const { output, isError } = await bash("tool probe --n 1 --s hello | sed 's/^/piped: /'");
	assert.equal(isError, false, output);
	assert.equal(output, 'piped: {"n":1,"s":"hello"}\n');
});

test("tool <name> - reads multiline JSON arguments from a heredoc", async () => {
	const { output, isError } = await bash(["tool probe - <<'EOF'", JSON.stringify({ n: 1, s: "one\ntwo\n" }, null, 2), "EOF"].join("\n"));
	assert.equal(isError, false, output);
	assert.deepEqual(JSON.parse(output), { n: 1, s: "one\ntwo\n" });
});

test("after cd, tool still reaches the bridge, and a relative path reaches the tool as typed", async () => {
	const { output, isError } = await bash("mkdir -p sub && cd sub && tool probe --n 1 --s ../cfg.txt");
	assert.equal(isError, false, output);
	assert.deepEqual(JSON.parse(output), { n: 1, s: "../cfg.txt" });
});

// Windows keeps a process's working directory from being removed.
test("tool still runs after a command removed the shell's directory", { skip: process.platform === "win32" }, async () => {
	const { output } = await bash('mkdir gone && cd gone && rmdir ../gone && tool probe --n 1; echo "exit=$?"');
	assert.match(output, /^\{"n":1\}$/m);
	assert.match(output, /exit=0/);
});

test("arguments reach the tool exactly as typed", async () => {
	const { output, isError } = await bash('tool probe --n 1 --s "// header" && tool probe --n 2 --s /usr/bin && tool probe --n 3 --s - </dev/null');
	assert.equal(isError, false, output);
	assert.deepEqual(output.trim().split("\n").map((line) => JSON.parse(line)), [
		{ n: 1, s: "// header" },
		{ n: 2, s: "/usr/bin" },
		{ n: 3, s: "-" },
	]);
});

test("backslashes and long commands reach bash intact", async () => {
	const source = String.raw`const re = '\\d+\\.' + "\\\\"`;
	const json = JSON.stringify({ n: 1, s: String.raw`a\\b` });
	const { output, isError } = await bash(
		[`cat > bs.js <<'EOF'`, source, "EOF", "tool probe - <<'EOF'", json, "EOF", `echo ${"x".repeat(9000)} END`].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "bs.js"), "utf8"), `${source}\n`);
	assert.deepEqual(JSON.parse(output.split("\n", 1)[0]!), { n: 1, s: String.raw`a\\b` });
	assert.match(output, /x END\s*$/);
});

test("xargs -P runs nested calls in parallel under the bash call", async () => {
	const before = toolCalls.length;
	const { id, output, isError } = await bash("printf 'x\\ny\\nz\\n' | xargs -P3 -I{} tool probe --n 1 --s {}");
	assert.equal(isError, false, output);
	assert.deepEqual(output.trim().split("\n").map((line) => JSON.parse(line).s).sort(), ["x", "y", "z"]);
	const nested = toolCalls.slice(before).filter((call) => call.toolName === "probe");
	assert.equal(nested.length, 3);
	for (const call of nested) {
		assert.equal(call.parentToolCallId, id);
		assert.ok(call.toolCallId.startsWith(`${id}/`), call.toolCallId);
	}
});

test("a tool_call hook that blocks the nested call exits 1, and the tool does not run", async () => {
	const { output } = await bash('tool probe --n 1 --s blocked; echo "exit=$?"');
	assert.match(output, /probe --s blocked is off limits/);
	assert.match(output, /exit=1/);
	assert.doesNotMatch(output, /"s":"blocked"/);
});

test("usage errors and excluded tools exit 2", async () => {
	const cases: [string, RegExp][] = [
		["tool probe --nope x", /unknown flag --nope/],
		["tool probe notes.txt", /unexpected argument "notes\.txt"/],
		["tool bash --command ls", /unknown tool "bash"/],
	];
	for (const [command, message] of cases) {
		const { output } = await bash(`${command}; echo "exit=$?"`);
		assert.match(output, message);
		assert.match(output, /exit=2/);
	}
});

test("a background job that outlives its bash call gets exit 3", async () => {
	const { isError, output } = await bash(
		'(sleep 1; tool probe --n 1; echo "late=$?" > late.log) >/dev/null 2>&1 &',
	);
	assert.equal(isError, false, output);
	assert.equal((await waitForFile(join(cwd, "late.log"), 10_000)).trim(), "late=3");
});

test("tool --list shows the extension's tool and none of Pi's built-in ones", async () => {
	const { output, isError } = await bash("tool --list");
	assert.equal(isError, false, output);
	assert.equal(output, "probe --n <int> [--s <str>] [--x <num>]: Echo the arguments as JSON.\n");
});

test("the bash description is exactly test/fixtures/bash.description.txt", async () => {
	const description = (await testSession.declarations()).get("bash")?.description;
	assert.equal(description, await readFile(new URL("./fixtures/bash.description.txt", import.meta.url), "utf8"));
});

test("long output is capped by default: the first and last 128 of 1,000 lines, and the full output in a file", async () => {
	const { output, isError } = await bash("seq 1 1000");
	assert.equal(isError, false, output);
	const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}`);
	const marker = /^\[\.\.\. 744 lines omitted\. Full output: (.+)\]$/m.exec(output);
	assert.ok(marker, output);
	assert.equal(output, [...numbers(1, 128), marker[0], ...numbers(873, 1000)].join("\n"));
	assert.equal(await readFile(marker[1]!, "utf8"), `${numbers(1, 1000).join("\n")}\n`);
});

test("the model sees the Shellmode section in the bash description", () => {
	assert.ok(bashDescription, "the faux model saw no bash declaration");
	assert.match(bashDescription, /^Execute a bash command/);
	assert.match(bashDescription, /This shell has a `tool` command/);
	assert.match(bashDescription, /\nTools:\n- probe --n <int> \[--s <str>\] \[--x <num>\]: Echo the arguments as JSON\.$/);
	// Nothing about Pi's file tools: no edit guidance and no search/replace markers.
	assert.doesNotMatch(bashDescription, /\b(edit|write)\b|<{7}|>{7}/);
});

test("a shellPath setting in Git Bash's /c/ form runs, as it does in Pi's own bash", { skip: process.platform !== "win32" }, async () => {
	const gitBash = getShellConfig().shell;
	const posixForm = gitBash.replace(/^([A-Za-z]):\\/, (_, drive: string) => `/${drive.toLowerCase()}/`).replaceAll("\\", "/");
	assert.notEqual(posixForm, gitBash);
	const other = await openSession({ extensionPaths: [EXTENSION], shellPath: posixForm });
	try {
		const { output, isError } = await other.bash("echo shell-ok");
		assert.equal(isError, false, output);
		assert.equal(output.trim(), "shell-ok");
	} finally {
		await other.dispose();
	}
});
