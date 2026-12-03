// Drives a real Pi session (faux model, real bash) with the extension loaded from its file path.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, getShellConfig } from "@earendil-works/pi-coding-agent";
import { openSession, type ShellResult, type TestSession } from "./session.ts";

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

/** The test's own extension: records every tool_call and blocks writes to blocked.txt. */
function hooks(pi: ExtensionAPI) {
	pi.on("tool_call", (event) => {
		toolCalls.push({ toolName: event.toolName, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId });
		const path = (event.input as { path?: unknown }).path;
		if (event.toolName === "write" && typeof path === "string" && basename(path) === "blocked.txt") {
			return { block: true, reason: "blocked.txt is off limits" };
		}
		return undefined;
	});
}

before(async () => {
	testSession = await openSession({
		extensionPaths: [EXTENSION],
		extensionFactories: [hooks],
		// Activate the excluded built-ins too, so excluding them is actually exercised.
		tools: ["read", "bash", "edit", "write", "ls", "grep", "find"],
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
	assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "edit", "find", "grep", "ls", "read", "write"]);
});

test("tool write output pipes into ordinary commands", async () => {
	const { output, isError } = await bash("tool write --path a.txt --content hello | sed 's/^/piped: /' && cat a.txt");
	assert.equal(isError, false, output);
	assert.match(output, /^piped: \S/m);
	assert.match(output, /hello$/);
	assert.equal(await readFile(join(cwd, "a.txt"), "utf8"), "hello");
});

test("tool edit - reads multiline JSON arguments from a heredoc", async () => {
	await bash("printf 'one\\ntwo\\nthree\\n' > multi.txt");
	const { output, isError } = await bash(
		[
			"tool edit - <<'EOF'",
			JSON.stringify({ path: "multi.txt", edits: [{ oldText: "one\ntwo\n", newText: "uno\ndos\n" }] }),
			"EOF",
		].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "multi.txt"), "utf8"), "uno\ndos\nthree\n");
});

test("tool edit <path> applies two search/replace blocks to a CRLF file and keeps its line endings", async () => {
	await writeFile(join(cwd, "crlf.txt"), "one\r\ntwo\r\nthree\r\nfour\r\n");
	const { output, isError } = await bash(
		[
			"tool edit crlf.txt <<'EOF'",
			"<<<<<<< SEARCH",
			"one",
			"two",
			"=======",
			"uno",
			"dos",
			">>>>>>> REPLACE",
			"",
			"<<<<<<< SEARCH",
			"four",
			"=======",
			"cuatro",
			">>>>>>> REPLACE",
			"EOF",
		].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "crlf.txt"), "utf8"), "uno\r\ndos\r\nthree\r\ncuatro\r\n");
});

test("tool write <path> writes the heredoc as the file's content", async () => {
	const { output, isError } = await bash(["tool write notes/w.txt <<'EOF'", "line 1", String.raw`  re = /\d+\\/ $HOME "q"`, "EOF"].join("\n"));
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "notes", "w.txt"), "utf8"), `line 1\n${String.raw`  re = /\d+\\/ $HOME "q"`}\n`);
});

test("tool write follows cd: a relative path lands in the shell's directory", async () => {
	const { output, isError } = await bash("mkdir -p cd-sub && cd cd-sub && tool write --path cfg.txt --content inner");
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "cd-sub", "cfg.txt"), "utf8"), "inner");
	assert.equal(existsSync(join(cwd, "cfg.txt")), false);
});

test("tool edit <path> follows cd and edits the file in the shell's directory", async () => {
	await bash("mkdir -p cd-edit");
	await writeFile(join(cwd, "same.txt"), "alpha\n");
	await writeFile(join(cwd, "cd-edit", "same.txt"), "alpha\n");
	const { output, isError } = await bash(
		["cd cd-edit && tool edit same.txt <<'EOF'", "<<<<<<< SEARCH", "alpha", "=======", "omega", ">>>>>>> REPLACE", "EOF"].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "cd-edit", "same.txt"), "utf8"), "omega\n");
	assert.equal(await readFile(join(cwd, "same.txt"), "utf8"), "alpha\n");
});

test("a call from Pi's own directory reaches the tool with the path as typed", async () => {
	const { output, isError } = await bash("tool write --path typed.txt --content x");
	assert.equal(isError, false, output);
	assert.equal(output, "Successfully wrote to typed.txt\n");
});

test("after cd into a link, tool puts a .. path where the shell's own redirect does", async () => {
	await mkdir(join(cwd, "elsewhere", "target"), { recursive: true });
	await symlink(join(cwd, "elsewhere", "target"), join(cwd, "link"), "junction");
	const { output, isError } = await bash("cd link && tool write --path ../by-tool.txt --content t && echo s > ../by-shell.txt");
	assert.equal(isError, false, output);
	const where = (name: string) => [cwd, join(cwd, "elsewhere")].filter((dir) => existsSync(join(dir, name)));
	assert.equal(where("by-shell.txt").length, 1);
	assert.deepEqual(where("by-tool.txt"), where("by-shell.txt"));
});

// Windows keeps a process's working directory from being removed.
test("tool still runs after a command removed the shell's directory", { skip: process.platform === "win32" }, async () => {
	const { output } = await bash(`mkdir gone && cd gone && rmdir ../gone && tool write --path '${join(cwd, "after-gone.txt")}' --content x; echo "exit=$?"`);
	assert.match(output, /exit=0/);
	assert.equal(await readFile(join(cwd, "after-gone.txt"), "utf8"), "x");
});

test("when Pi's working directory is a link, calls keep paths relative, from it and after cd", async () => {
	const linked = await openSession({ extensionPaths: [EXTENSION], linkedCwd: true });
	try {
		const here = await linked.bash("tool write --path typed.txt --content x");
		assert.equal(here.isError, false, here.output);
		assert.equal(here.output, "Successfully wrote to typed.txt\n");
		const moved = await linked.bash("mkdir -p sub && cd sub && tool write --path cfg.txt --content y");
		assert.equal(moved.isError, false, moved.output);
		assert.equal(moved.output, `Successfully wrote to ${join("sub", "cfg.txt")}\n`);
		assert.equal(await readFile(join(linked.cwd, "sub", "cfg.txt"), "utf8"), "y");
	} finally {
		await linked.dispose();
	}
});

test("after cd into a directory named like a file mention, tool writes inside it", async () => {
	const { output, isError } = await bash("mkdir -p @app && cd @app && tool write --path page.txt --content p");
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "@app", "page.txt"), "utf8"), "p");
	assert.equal(existsSync(join(cwd, "app", "page.txt")), false);
});

test("a malformed tool edit block exits 2 and leaves the file alone", async () => {
	await writeFile(join(cwd, "keep.txt"), "alpha\n");
	const { output } = await bash(["tool edit keep.txt <<'EOF'", "<<<<<<< SEARCH", "alpha", "EOF", 'echo "exit=$?"'].join("\n"));
	assert.match(output, /has no =======/);
	assert.match(output, /exit=2/);
	assert.equal(await readFile(join(cwd, "keep.txt"), "utf8"), "alpha\n");
});

test("arguments reach the tool exactly as typed", async () => {
	const { output, isError } = await bash(
		'tool write --path c.ts --content "// header" && tool write --path usr.txt --content /usr/bin && tool write --path dash.txt --content - </dev/null',
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "c.ts"), "utf8"), "// header");
	assert.equal(await readFile(join(cwd, "usr.txt"), "utf8"), "/usr/bin");
	assert.equal(await readFile(join(cwd, "dash.txt"), "utf8"), "-");
});

test("backslashes and long commands reach bash intact", async () => {
	const source = String.raw`const re = '\\d+\\.' + "\\\\"`;
	const json = JSON.stringify({ path: "j.txt", content: String.raw`a\\b` });
	const { output, isError } = await bash(
		[`cat > bs.js <<'EOF'`, source, "EOF", "tool write - <<'EOF'", json, "EOF", `echo ${"x".repeat(9000)} END`].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "bs.js"), "utf8"), `${source}\n`);
	assert.equal(await readFile(join(cwd, "j.txt"), "utf8"), String.raw`a\\b`);
	assert.match(output, /x END\s*$/);
});

test("Git Bash drive paths resolve through Pi's own path handling", { skip: process.platform !== "win32" }, async () => {
	const drivePath = cwd.replace(/^([A-Za-z]):\\/, (_, drive: string) => `/${drive.toLowerCase()}/`).replaceAll("\\", "/");
	const { output, isError } = await bash(`tool write --path ${drivePath}/abs.txt --content abs`);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "abs.txt"), "utf8"), "abs");
});

test("xargs -P runs nested calls in parallel under the bash call", async () => {
	const before = toolCalls.length;
	const { id, output, isError } = await bash("printf 'x\\ny\\nz\\n' | xargs -P3 -I{} tool write --path {}.txt --content {}");
	assert.equal(isError, false, output);
	for (const name of ["x", "y", "z"]) assert.equal(await readFile(join(cwd, `${name}.txt`), "utf8"), name);
	const nested = toolCalls.slice(before).filter((call) => call.toolName === "write");
	assert.equal(nested.length, 3);
	for (const call of nested) {
		assert.equal(call.parentToolCallId, id);
		assert.ok(call.toolCallId.startsWith(`${id}/`), call.toolCallId);
	}
});

test("a tool_call hook that blocks the nested call exits 1 and writes nothing", async () => {
	const { output } = await bash('tool write --path blocked.txt --content x; echo "exit=$?"');
	assert.match(output, /blocked\.txt is off limits/);
	assert.match(output, /exit=1/);
	assert.equal(existsSync(join(cwd, "blocked.txt")), false);
});

test("usage errors and excluded tools exit 2", async () => {
	const unknownFlag = await bash('tool write --nope x; echo "exit=$?"');
	assert.match(unknownFlag.output, /unknown flag --nope/);
	assert.match(unknownFlag.output, /exit=2/);
	const nestedBash = await bash('tool bash --command ls; echo "exit=$?"');
	assert.match(nestedBash.output, /unknown tool "bash"/);
	assert.match(nestedBash.output, /exit=2/);
});

test("a background job that outlives its bash call gets exit 3", async () => {
	const { isError, output } = await bash(
		'(sleep 1; tool write --path late.txt --content x; echo "late=$?" > late.log) >/dev/null 2>&1 &',
	);
	assert.equal(isError, false, output);
	assert.equal((await waitForFile(join(cwd, "late.log"), 10_000)).trim(), "late=3");
	assert.equal(existsSync(join(cwd, "late.txt")), false);
});

test("tool --list shows callable tools and hides the excluded ones", async () => {
	const { output, isError } = await bash("tool --list");
	assert.equal(isError, false, output);
	const names = output.trim().split("\n").map((line) => line.split(/\s+/, 1)[0]);
	assert.ok(names.includes("write") && names.includes("edit"), output);
	for (const name of ["read", "ls", "grep", "find", "bash"]) assert.ok(!names.includes(name), `${name} listed:\n${output}`);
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
	assert.match(bashDescription, /\n- write --path <str> --content <str>: /);
	assert.match(bashDescription, /\n- edit --path <str> --edits <json>: /);
	assert.doesNotMatch(bashDescription, /\n- read\b/);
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
