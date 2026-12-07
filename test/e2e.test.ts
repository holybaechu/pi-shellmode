// Drives a real Pi session (faux model, real bash) with the extension loaded from its file path.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, getShellConfig } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension } from "../src/index.ts";
import { openSession, probeTool, recordUI, type ShellResult, type TestSession } from "./session.ts";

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

/** The test's own extension: records every tool_call and blocks `shellmode tools probe --s blocked`. */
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

test("shellmode output pipes into ordinary commands", async () => {
	const { output, isError } = await bash("shellmode tools probe --n 1 --s hello | sed 's/^/piped: /'");
	assert.equal(isError, false, output);
	assert.equal(output, 'piped: {"n":1,"s":"hello"}\n');
});

test("shellmode tools <tool> - reads multiline JSON arguments from a heredoc", async () => {
	const { output, isError } = await bash(["shellmode tools probe - <<'EOF'", JSON.stringify({ n: 1, s: "one\ntwo\n" }, null, 2), "EOF"].join("\n"));
	assert.equal(isError, false, output);
	assert.deepEqual(JSON.parse(output), { n: 1, s: "one\ntwo\n" });
});

test("after cd, shellmode still reaches the bridge, and a relative path reaches the tool as typed", async () => {
	const { output, isError } = await bash("mkdir -p sub && cd sub && shellmode tools probe --n 1 --s ../cfg.txt");
	assert.equal(isError, false, output);
	assert.deepEqual(JSON.parse(output), { n: 1, s: "../cfg.txt" });
});

// Windows keeps a process's working directory from being removed.
test("shellmode still runs after a command removed the shell's directory", { skip: process.platform === "win32" }, async () => {
	const { output } = await bash('mkdir gone && cd gone && rmdir ../gone && shellmode tools probe --n 1; echo "exit=$?"');
	assert.match(output, /^\{"n":1\}$/m);
	assert.match(output, /exit=0/);
});

test("arguments reach the tool exactly as typed", async () => {
	const { output, isError } = await bash('shellmode tools probe --n 1 --s "// header" && shellmode tools probe --n 2 --s /usr/bin && shellmode tools probe --n 3 --s - </dev/null');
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
		[`cat > bs.js <<'EOF'`, source, "EOF", "shellmode tools probe - <<'EOF'", json, "EOF", `echo ${"x".repeat(9000)} END`].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.equal(await readFile(join(cwd, "bs.js"), "utf8"), `${source}\n`);
	assert.deepEqual(JSON.parse(output.split("\n", 1)[0]!), { n: 1, s: String.raw`a\\b` });
	assert.match(output, /x END\s*$/);
});

test("xargs -P runs nested calls in parallel under the bash call", async () => {
	const before = toolCalls.length;
	const { id, output, isError } = await bash("printf 'x\\ny\\nz\\n' | xargs -P3 -I{} shellmode tools probe --n 1 --s {}");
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
	const { output } = await bash('shellmode tools probe --n 1 --s blocked; echo "exit=$?"');
	assert.match(output, /probe --s blocked is off limits/);
	assert.match(output, /exit=1/);
	assert.doesNotMatch(output, /"s":"blocked"/);
});

test("usage errors and excluded tools exit 2", async () => {
	const cases: [string, RegExp][] = [
		["shellmode tools probe --nope x", /unknown flag --nope/],
		["shellmode tools probe notes.txt", /unexpected argument "notes\.txt"/],
		["shellmode tools bash --command ls", /^unknown tool "bash" of shellmode tools\nTools: probe$/m],
		["shellmode probe --n 1", /^unknown group "probe"\nGroups: tools$/m],
		["shellmode zappier --list", /^unknown group "zappier"\nGroups: tools$/m],
	];
	for (const [command, message] of cases) {
		const { output } = await bash(`${command}; echo "exit=$?"`);
		assert.match(output, message);
		assert.match(output, /exit=2/);
	}
});

test("a background job that outlives its bash call gets exit 3", async () => {
	const { isError, output } = await bash(
		'(sleep 1; shellmode tools probe --n 1; echo "late=$?" > late.log) >/dev/null 2>&1 &',
	);
	assert.equal(isError, false, output);
	assert.equal((await waitForFile(join(cwd, "late.log"), 10_000)).trim(), "late=3");
});

test("shellmode --list lists the tools group, and shellmode tools --list its tool and none of Pi's built-in ones", async () => {
	assert.equal((await bash("shellmode --list")).output, "tools: 1 tool. shellmode tools --list lists it\n");
	const { output, isError } = await bash("shellmode tools --list");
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
	assert.match(bashDescription, /In this shell, `shellmode` runs Pi tools/);
	assert.match(bashDescription, /\nGroups:\n- tools \(1 tool\):\n {2}- probe --n <int> \[--s <str>\] \[--x <num>\]: Echo the arguments as JSON\.$/);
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

test("hands nothing to another shellmode on PATH: a flag it does not own, --, and Pi's subcommands are usage errors", async () => {
	await stubCommand(cwd, "shellmode");
	const { output, isError } = await bash(
		[
			// The stub comes after the command's own directory.
			'export PATH="$(dirname "$(command -v shellmode)"):$PWD/stub:$PATH"',
			'shellmode --version; echo "exit=$?"',
			'shellmode -- tools probe --n 1; echo "exit=$?"',
			'echo in | shellmode install npm:x; echo "exit=$?"',
		].join("\n"),
	);
	assert.equal(isError, false, output);
	assert.doesNotMatch(output, /stub ran/);
	assert.deepEqual(output.match(/^(expected .*|unknown .*|exit=\d+)$/gm), [
		"expected a group name, got --version",
		"exit=2",
		"expected a group name, got --",
		"exit=2",
		'unknown group "install"',
		"exit=2",
	]);
});

/** Writes `<dir>/stub/<name>`, a program that prints `stub ran`. */
async function stubCommand(dir: string, name: string): Promise<void> {
	await mkdir(join(dir, "stub"), { recursive: true });
	await writeFile(join(dir, "stub", name), "#!/bin/sh\necho stub ran\n", { mode: 0o755 });
}

describe("images", () => {
	// A 1x1 PNG.
	const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
	let images: TestSession;

	function snapTool(pi: ExtensionAPI) {
		pi.registerTool({
			name: "snap",
			label: "snap",
			description: "Take a picture.",
			parameters: Type.Object({}),
			execute: async () => ({ content: [{ type: "text", text: "a picture" }, { type: "image", data: PNG, mimeType: "image/png" }], details: undefined }),
		});
	}

	/** The parts the next request carried for the call, image data left out. */
	const parts = ({ sent }: ShellResult) => sent.map((part) => (part.type === "image" ? `image ${part.mimeType}` : "text"));

	before(async () => {
		images = await openSession({ extensionPaths: [EXTENSION], extensionFactories: [snapTool] });
	});

	after(async () => {
		await images?.dispose();
	});

	test("a nested call's image reaches the model in the next request, after the shell call's text", async () => {
		const result = await images.bash("shellmode tools snap");
		assert.equal(result.isError, false, result.output);
		assert.equal(result.output, "a picture\n[image 1 attached: image/png]\n");
		assert.deepEqual(parts(result), ["text", "image image/png"]);
	});

	test("a shell call attaches 4 images, and the line of each one past them says it is left out", async () => {
		const result = await images.bash("for i in 1 2 3 4 5; do shellmode tools snap | tail -1; done");
		assert.equal(
			result.output,
			[1, 2, 3, 4].map((n) => `[image ${n} attached: image/png]\n`).join("") + "[image omitted: image/png; a shell call attaches at most 4 images and 20 MiB]\n",
		);
		assert.deepEqual(parts(result), ["text", ...Array(4).fill("image image/png")]);
	});

	test("a shell call that fails keeps its images", async () => {
		const result = await images.bash("shellmode tools snap; exit 1");
		assert.equal(result.isError, true);
		assert.match(result.output, /\[image 1 attached: image\/png\][\s\S]*exited with code 1/);
		assert.deepEqual(parts(result), ["text", "image image/png"]);
	});

	test("a shell call that times out keeps its images", async () => {
		const result = await images.call("bash", { command: "shellmode tools snap; sleep 30", timeout: 1 });
		assert.equal(result.isError, true);
		assert.match(result.output, /\[image 1 attached: image\/png\][\s\S]*timed out after 1 second/);
		assert.deepEqual(parts(result), ["text", "image image/png"]);
	});

	test("the output cap leaves the images alone", async () => {
		const result = await images.bash("shellmode tools snap; seq 1 1000");
		assert.match(result.output, /^a picture\n\[image 1 attached: image\/png\]\n[\s\S]*lines omitted/);
		assert.deepEqual(parts(result), ["text", "image image/png"]);
	});
});

describe("a command named epsilon", () => {
	let epsilon: TestSession;

	before(async () => {
		epsilon = await openSession({ extensionFactories: [createShellmodeExtension({ command: "epsilon" }), probeTool] });
	});

	after(async () => {
		await epsilon?.dispose();
	});

	test("runs the tools, and says its name in the section, its usage and its errors", async () => {
		const { output, declared } = await epsilon.bash('epsilon tools probe --n 1\nepsilon --help\nepsilon zappier; echo "exit=$?"');
		assert.match(declared.get("bash")?.description ?? "", /In this shell, `epsilon` runs Pi tools/);
		assert.match(output, /^\{"n":1\}\nUsage:\n {2}epsilon \[--json\] <group> <tool> /);
		assert.match(output, /unknown group "zappier"\nGroups: tools\nexit=2\n$/);
		assert.doesNotMatch(output, /\bshellmode\b/);
	});

	test("puts no shellmode on PATH", async () => {
		const { output } = await epsilon.bash('case $(command -v shellmode) in *shellmode-bin-*) echo shadowed ;; esac; echo done');
		assert.equal(output, "done\n");
	});

	test("must be one word that starts with a letter, and no Windows device name", () => {
		for (const command of ["", "1pi", "pi tool", "p.i", "con", "COM1", "nul"]) {
			assert.throws(() => createShellmodeExtension({ command }), /command must be one word/, command);
		}
		for (const command of ["shellmode", "pi", "epsilon", "my-agent", "Pi_2", "console"]) createShellmodeExtension({ command });
	});
});

describe("a program named like the command on PATH", () => {
	const POWERSHELL = ["+powershell", "-bash"];
	const warning = (program: string) => `warning: Shellmode: in Pi's shells, shellmode runs Pi tools and hides ${program}. To reach it there, set Shellmode's command option to another name.`;

	/**
	 * What a new session with Pi's `tools` notifies, with a new dir first on PATH, as `entry` writes it, that holds the
	 * empty file `file`. The notices name the dir `<dir>`.
	 */
	async function notices(file?: string, tools?: string[], entry = (dir: string) => dir): Promise<string[]> {
		const key = Object.keys(process.env).find((name) => name.toLowerCase() === "path") ?? "PATH";
		const path = process.env[key];
		const dir = await mkdtemp(join(tmpdir(), "shellmode-path-"));
		try {
			if (file) await writeFile(join(dir, file), "", { mode: 0o755 });
			process.env[key] = `${entry(dir)}${delimiter}${path}`;
			const testSession = await openSession({ extensionPaths: [EXTENSION], tools });
			try {
				return (await recordUI(testSession.session)).notices.map((notice) => notice.replaceAll(dir, "<dir>"));
			} finally {
				await testSession.dispose();
			}
		} finally {
			process.env[key] = path;
			await rm(dir, { recursive: true, force: true });
		}
	}

	test("gets a warning that names its path and the command option", async () => {
		const file = process.platform === "win32" ? "shellmode.exe" : "shellmode";
		assert.deepEqual(await notices(file), [warning(join("<dir>", file))]);
	});

	test("gets no warning when there is none", async () => {
		assert.deepEqual(await notices(), []);
	});

	describe("on Windows", { skip: process.platform !== "win32" && "Windows runs a program by its extension" }, () => {
		test("gets a warning only when an active shell runs it by the command's name: Git Bash no .ps1 or .cmd, PowerShell no file without an extension", async () => {
			assert.deepEqual(await notices("shellmode.ps1"), []);
			assert.deepEqual(await notices("shellmode.cmd"), []);
			assert.deepEqual(await notices("shellmode"), [warning(join("<dir>", "shellmode"))]);
			assert.deepEqual(await notices("shellmode.ps1", POWERSHELL), [warning(join("<dir>", "shellmode.ps1"))]);
			assert.deepEqual(await notices("shellmode.cmd", POWERSHELL), [warning(join("<dir>", "shellmode.cmd"))]);
			const pathext = process.env.PATHEXT;
			process.env.PATHEXT = ".EXE;;.CMD;";
			try {
				assert.deepEqual(await notices("shellmode", POWERSHELL), []);
			} finally {
				process.env.PATHEXT = pathext;
			}
		});

		test("gets a warning from a quoted PATH entry, which names the path without its quotes", async () => {
			assert.deepEqual(await notices("shellmode.exe", undefined, (dir) => `"${dir}"`), [warning(join("<dir>", "shellmode.exe"))]);
		});
	});
});
