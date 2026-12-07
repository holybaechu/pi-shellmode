// Pi's MCP extension with real stdio servers: each server is a shell command, such as `demo upper --text hi`.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { createCodemodeExtension, createToolSearchExtension, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension } from "../src/index.ts";
import { mcpExtension, mcpServer, openSession, recordUI, type ShellResult, type TestSession } from "./session.ts";

const SECTION_INTRO =
	"MCP servers whose tools are not declared to you. Each server below is a shell command: `<server> --list` lists its tools with their flags, `<server> <tool> --key value` runs one, and `<server> <tool> --help` describes it.";

/** The `mcp_servers` section of a request's system prompt. */
function serversSection(system: string): string | undefined {
	return /<mcp_servers>\n([^]*?)\n<\/mcp_servers>/.exec(system)?.[1];
}

/** A command prefix that holds up the shell's listing until it is stopped, with no program a stop could miss. */
const STALL = "while :; do :; done";

/** Watches every way Node starts a process, until `restore`. */
function watchProcesses() {
	const starts = (["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"] as const).map((method) => mock.method(childProcess, method));
	syncBuiltinESMExports();
	return {
		/** How many processes started. */
		started: () => starts.reduce((sum, start) => sum + start.mock.callCount(), 0),
		/** How many of them ran `file`. */
		ran: (file: string) => starts.reduce((sum, start) => sum + start.mock.calls.filter(({ arguments: [started] }) => started === file).length, 0),
		restore() {
			for (const start of starts) start.mock.restore();
			syncBuiltinESMExports();
		},
	};
}

for (const exposure of ["deferred", "codemode"] as const) {
	describe(`an MCP server at ${exposure} exposure`, () => {
		let testSession: TestSession;
		let logDir: string;
		let first: ShellResult;
		/** Whether the server had registered its tools when the first bash call started. */
		let connectedAtFirstCall: boolean | undefined;
		const watch = (pi: ExtensionAPI) => {
			pi.on("tool_call", () => {
				connectedAtFirstCall ??= pi.getAllTools().some((tool) => tool.name === "mcp__demo__upper");
			});
		};

		before(async () => {
			logDir = await mkdtemp(join(tmpdir(), "shellmode-mcp-"));
			// The server connects two seconds after it starts, well after the first call, which first waits for the shells' commands.
			testSession = await openSession({
				extensionFactories: [
					createShellmodeExtension(),
					createCodemodeExtension(),
					createToolSearchExtension(),
					watch,
					mcpServer("demo", exposure, 2000),
					mcpExtension(join(logDir, "mcp.log")),
				],
			});
			// The MCP extension starts its servers once the session binds its extensions.
			await testSession.session.bindExtensions({});
			first = await testSession.bash("demo upper --text hi");
		});

		after(async () => {
			await testSession?.dispose();
			await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
		});

		test("the server's command runs its tools, and its first call waits for the server to connect", async () => {
			assert.equal(connectedAtFirstCall, false);
			assert.doesNotMatch(first.declared.get("bash")?.description ?? "", /demo/);
			assert.equal(first.isError, false, first.output);
			assert.equal(first.output, "HI\n");
			const { output, isError } = await testSession.bash("demo echo --text hi");
			assert.equal(isError, false, output);
			assert.equal(output, "echo: hi\n");
		});

		test("requests declare bash alone, whose description gives the server's command one line", async () => {
			const { declared } = await testSession.bash("true");
			assert.deepEqual([...declared.keys()], ["bash"]);
			assert.match(
				declared.get("bash")?.description ?? "",
				/\n\nEach command below runs the tools of one namespace, such as an MCP server, [^]*\nCommands:\n- demo \(2 tools\): Echoes text back$/,
			);
		});

		test("the mcp_servers section the model receives names the server's command, from the first request on", async () => {
			const { system } = await testSession.bash("true");
			for (const prompt of [first.system, system]) assert.equal(serversSection(prompt), `${SECTION_INTRO}\n- demo: Echoes text back`);
		});

		test("--list lists the server's tools by their own names, and --help names the command", async () => {
			const list = await testSession.bash("demo --list");
			assert.equal(list.output, "echo --text <str>: Echo text back\nupper --text <str>: Upper-case text\n");
			const usage = await testSession.bash("demo --help");
			assert.match(usage.output, /^Usage:\n {2}demo \[--json\] <name> \[--key value \| --key=value\]\.\.\.\n/);
			const help = await testSession.bash("demo upper --help");
			assert.equal(
				help.output,
				"Upper-case text\n\nUsage: demo [--json] upper [flags]\nFlags:\n  --text <string> (required)\nOr pass every argument as one JSON object on stdin: `demo upper - <<'EOF'`\n",
			);
		});

		test("the server's command reads every argument as JSON on stdin", async () => {
			const { output, isError } = await testSession.bash(`demo upper - <<'EOF'\n{"text": "a \\"quoted\\" word"}\nEOF`);
			assert.equal(isError, false, output);
			assert.equal(output, 'A "QUOTED" WORD\n');
		});

		test("tool --list ends with the server's command, and tool does not run the server's tools", async () => {
			const list = await testSession.bash("tool --list");
			assert.equal(list.output, "demo: 2 tools. demo --list lists them\n");
			const { output } = await testSession.bash('tool mcp__demo__upper --text hi\necho "exit=$?"');
			assert.equal(output, 'unknown tool "mcp__demo__upper". Run tool --list\nexit=2\n');
		});
	});
}

describe("one codemode MCP server named zapier, with bash alone", () => {
	// The setup the benchmark measures. What the model sees and gets back must not drift.
	let testSession: TestSession;
	let logDir: string;

	before(async () => {
		logDir = await mkdtemp(join(tmpdir(), "shellmode-zapier-"));
		testSession = await openSession({
			extensionFactories: [createShellmodeExtension(), createCodemodeExtension(), createToolSearchExtension(), mcpServer("zapier", "codemode", 2000), mcpExtension(join(logDir, "mcp.log"))],
		});
		await testSession.session.bindExtensions({});
	});

	after(async () => {
		await testSession?.dispose();
		await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("the bash description, the mcp_servers section, and the commands' output stay as test/fixtures/zapier.bash.description.txt and this test pin them", async () => {
		const description = await readFile(new URL("./fixtures/zapier.bash.description.txt", import.meta.url), "utf8");
		const section = `${SECTION_INTRO}\n- zapier: Echoes text back`;
		const calls = [
			["zapier --list", "echo --text <str>: Echo text back\nupper --text <str>: Upper-case text\n"],
			[
				"zapier upper --help",
				"Upper-case text\n\nUsage: zapier [--json] upper [flags]\nFlags:\n  --text <string> (required)\nOr pass every argument as one JSON object on stdin: `zapier upper - <<'EOF'`\n",
			],
			["zapier upper --text hi", "HI\n"],
			["tool --list", "zapier: 2 tools. zapier --list lists them\n"],
		] as const;
		for (const [index, [command, output]] of calls.entries()) {
			const result = await testSession.bash(command);
			assert.deepEqual({ output: result.output, isError: result.isError }, { output, isError: false }, command);
			assert.deepEqual([...result.declared.keys()], ["bash"], command);
			// The first request goes out before the server connects, so the description is still Pi's own.
			assert.equal(result.declared.get("bash")?.description, index === 0 ? description.split("\n\n", 1)[0] : description, command);
			assert.equal(serversSection(result.system), section, command);
		}
	});
});

describe("MCP servers named like commands the shell has", () => {
	let testSession: TestSession;
	let dir: string;
	const { PATH } = process.env;

	before(async () => {
		// `test` is a bash builtin, and `shadowed` and `mcp-shadowed` programs on PATH.
		dir = await mkdtemp(join(tmpdir(), "shellmode-shadowed-"));
		await mkdir(join(dir, "bin"));
		for (const program of ["shadowed", "mcp-shadowed"]) {
			await writeFile(join(dir, "bin", program), `#!/bin/sh\necho the ${program} program\n`);
			await chmod(join(dir, "bin", program), 0o755);
		}
		process.env.PATH = [join(dir, "bin"), PATH].join(delimiter);
		testSession = await openSession({
			extensionFactories: [createShellmodeExtension(), createToolSearchExtension(), mcpServer("test", "deferred"), mcpServer("shadowed", "deferred"), mcpExtension(join(dir, "mcp.log"))],
		});
		await testSession.session.bindExtensions({});
	});

	after(async () => {
		await testSession?.dispose();
		process.env.PATH = PATH;
		await rm(dir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("take their namespace's name with __ turned into -, numbered when the shell has that too, and the shell's own commands still run", async () => {
		const { output, isError, system } = await testSession.bash("mcp-test upper --text a && mcp-shadowed-2 upper --text b && test 1 = 1 && shadowed && mcp-shadowed");
		assert.equal(isError, false, output);
		assert.equal(output, "A\nB\nthe shadowed program\nthe mcp-shadowed program\n");
		assert.equal(serversSection(system), `${SECTION_INTRO}\n- mcp-shadowed-2: Echoes text back\n- mcp-test: Echoes text back`);
		const list = await testSession.bash("tool --list");
		assert.deepEqual(list.output.trim().split("\n").sort(), ["mcp-shadowed-2: 2 tools. mcp-shadowed-2 --list lists them", "mcp-test: 2 tools. mcp-test --list lists them"]);
	});
});

/** The commands that namespaces of one tool each get, in the order given, in a session with bash alone. */
async function commandsOf(namespaces: readonly string[]) {
	const register = (pi: ExtensionAPI) => {
		for (const namespace of namespaces)
			pi.registerTool({
				name: `${namespace}__probe`,
				label: "probe",
				namespace: { name: namespace, description: "Echoes n" },
				description: "Echo n.",
				parameters: Type.Object({ n: Type.Integer() }),
				execute: async (_id, { n }) => ({ content: [{ type: "text", text: `${n}` }], details: undefined }),
			});
	};
	const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), register] });
	try {
		const description = (await testSession.declarations()).get("bash")?.description ?? "";
		return [...description.matchAll(/^- (\S+) \(1 tool\)/gm)].map(([, command]) => command);
	} finally {
		await testSession.dispose();
	}
}

describe("namespaces named like a shell's commands, or like none", () => {
	test("an MCP server named like a PowerShell cmdlet never takes that name while PowerShell is available, even a cmdlet of a module no session loads", { skip: process.platform !== "win32" && "PowerShell runs on Windows here" }, async () => {
		// Cmdlets PowerShell finds ahead of PATH, the ones bin/tool.ps1 calls, and one of the NetAdapter module.
		const cmdlets = ["get-item", "Select-String", "convertto-json", "clear-host", "get-command", "join-path", "new-object", "remove-item", "set-content", "Get-NetAdapter"];
		assert.deepEqual(await commandsOf(cmdlets.map((cmdlet) => `mcp__${cmdlet}`)), cmdlets.map((cmdlet) => `mcp-${cmdlet.replaceAll("-", "_")}`));
	});

	test("an MCP server named like no command, such as open-meteo, takes its own name", async () => {
		const servers = ["open-meteo", "search-api", "test-runner"];
		assert.deepEqual(await commandsOf(servers.map((server) => `mcp__${server}`)), servers);
	});

	test("a namespace named like a program on PATH, such as find, takes that name numbered", async () => {
		assert.deepEqual(await commandsOf(["find"]), ["find-2"]);
	});
});

describe("an MCP server at direct exposure", () => {
	let testSession: TestSession;
	let logDir: string;

	before(async () => {
		logDir = await mkdtemp(join(tmpdir(), "shellmode-direct-"));
		// The first prompt waits for it, and it connects while that prompt starts.
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), mcpServer("demo", "direct", 300), mcpExtension(join(logDir, "mcp.log"))] });
		await testSession.session.bindExtensions({});
	});

	after(async () => {
		await testSession?.dispose();
		await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("the first request's bash description gives the server's command one line, and does not declare its tools", async () => {
		const { output, isError, declared } = await testSession.bash("demo upper --text hi");
		assert.equal(isError, false, output);
		assert.equal(output, "HI\n");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.match(declared.get("bash")?.description ?? "", /\nCommands:\n- demo \(2 tools\): Echoes text back$/);
	});
});

describe("a server's command typed in another case", { skip: !["win32", "darwin"].includes(process.platform) && "file names here tell case apart" }, () => {
	let testSession: TestSession;
	let logDir: string;

	before(async () => {
		logDir = await mkdtemp(join(tmpdir(), "shellmode-case-"));
		testSession = await openSession({
			extensionFactories: [createShellmodeExtension(), createToolSearchExtension(), mcpServer("demo", "deferred", 2000), mcpExtension(join(logDir, "mcp.log"))],
		});
		await testSession.session.bindExtensions({});
	});

	after(async () => {
		await testSession?.dispose();
		await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("runs the server's tools, and its first call waits for the server to connect", async () => {
		const { output, isError } = await testSession.bash("Demo upper --text hi");
		assert.equal(isError, false, output);
		assert.equal(output, "HI\n");
	});
});

/** Tools of two namespaces: `_internal`, which is no command name, and `docs`, in which two tools are named `search`. */
function namespacedTools(pi: ExtensionAPI) {
	const internal = { name: "_internal", description: "Internal tools" };
	const docs = { name: "docs", description: "Searches the docs" };
	const reply = (text: string) => ({ content: [{ type: "text" as const, text }], details: undefined });
	pi.registerTool({
		name: "_internal__probe",
		label: "probe",
		namespace: internal,
		description: "Echo n.",
		promptGuidelines: ["Pass n as a whole number."],
		parameters: Type.Object({ n: Type.Integer() }),
		execute: async (_id, { n }) => reply(`probe: ${n}`),
	});
	pi.registerTool({
		name: "docs__search",
		label: "search",
		namespace: docs,
		description: "Search by query.",
		parameters: Type.Object({ q: Type.String() }),
		execute: async (_id, { q }) => reply(`docs__search: ${q}`),
	});
	pi.registerTool({
		name: "search",
		label: "search",
		namespace: docs,
		description: "Search by number.",
		parameters: Type.Object({ n: Type.Integer() }),
		execute: async (_id, { n }) => reply(`search: ${n}`),
	});
}

describe("a namespace that registers while a shell call runs", () => {
	let testSession: TestSession;

	before(async () => {
		const late = (pi: ExtensionAPI) => {
			let registered = false;
			pi.on("tool_call", () => {
				if (registered) return;
				registered = true;
				setTimeout(() => {
					pi.registerTool({
						name: "late__probe",
						label: "probe",
						namespace: { name: "late" },
						description: "Echo n.",
						parameters: Type.Object({ n: Type.Integer() }),
						execute: async (_id, { n }) => ({ content: [{ type: "text", text: `late: ${n}` }], details: undefined }),
					});
				}, 200);
			});
		};
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), late] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("is no command of that call, which tool --list agrees with, and is one of the next call", async () => {
		const { output } = await testSession.bash("sleep 1; tool --list; late --list 2>/dev/null || echo no late here");
		assert.equal(output, "no late here\n");
		const next = await testSession.bash("late probe --n 1");
		assert.equal(next.output, "late: 1\n");
	});
});

describe("namespaces of extension tools", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("a namespace whose name is no command name gets a command, and a hidden tool's guidelines show in its --list and --help", async () => {
		const { output, isError, declared } = await testSession.bash("internal probe --n 1");
		assert.equal(isError, false, output);
		assert.equal(output, "probe: 1\n");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.match(declared.get("bash")?.description ?? "", /\nCommands:\n- internal \(1 tool\): Internal tools\n- docs \(2 tools\): Searches the docs$/);
		const list = await testSession.bash("internal --list");
		assert.equal(list.output, "probe --n <int>: Echo n.\n  - Pass n as a whole number.\n");
		const help = await testSession.bash("internal probe --help");
		assert.equal(
			help.output,
			"Echo n.\n- Pass n as a whole number.\n\nUsage: internal [--json] probe [flags]\nFlags:\n  --n <integer> (required)\nOr pass every argument as one JSON object on stdin: `internal probe - <<'EOF'`\n",
		);
	});

	test("each namespace gets a command when the shell cannot list its commands, which it is asked once a session", async () => {
		// Node runs in place of bash, and fails to list its commands.
		const noList = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools], shellPath: process.execPath });
		const processes = watchProcesses();
		try {
			for (let request = 0; request < 3; request++) {
				const declared = await noList.declarations();
				assert.deepEqual([...declared.keys()], ["bash"]);
				assert.match(declared.get("bash")?.description ?? "", /\nCommands:\n- internal \(1 tool\): Internal tools\n- docs \(2 tools\): Searches the docs$/);
			}
			assert.equal(processes.ran(process.execPath), 1);
		} finally {
			processes.restore();
			await noList.dispose();
		}
	});

	test("two tools that share a name in their namespace keep their full names, and each runs itself", async () => {
		const list = await testSession.bash("docs --list");
		assert.equal(list.output, "docs__search --q <str>: Search by query.\nsearch --n <int>: Search by number.\n");
		const { output, isError } = await testSession.bash("docs docs__search --q x && docs search --n 2");
		assert.equal(isError, false, output);
		assert.equal(output, "docs__search: x\nsearch: 2\n");
	});
});

describe("a session's commands", () => {
	test("come from one listing of the shells' commands, and naming a namespace starts no process", async () => {
		let api: ExtensionAPI | undefined;
		const keepApi = (pi: ExtensionAPI) => {
			api = pi;
		};
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools, keepApi] });
		const processes = watchProcesses();
		try {
			await testSession.declarations();
			const listed = processes.started();
			api?.registerTool({
				name: "late__probe",
				label: "probe",
				namespace: { name: "late", description: "Late tools" },
				description: "Echo n.",
				parameters: Type.Object({ n: Type.Integer() }),
				execute: async (_id, { n }) => ({ content: [{ type: "text", text: `late: ${n}` }], details: undefined }),
			});
			testSession.session.setActiveToolsByName(testSession.session.getActiveToolNames());
			const declared = await testSession.declarations();
			assert.match(declared.get("bash")?.description ?? "", /\n- late \(1 tool\): Late tools$/);
			assert.equal(processes.started(), listed);
			// What the watch sees: a shell call starts its shell.
			assert.equal((await testSession.bash("late probe --n 1")).output, "late: 1\n");
			assert.ok(processes.started() > listed);
		} finally {
			processes.restore();
			await testSession.dispose();
		}
	});

	test("include the servers the mcp_servers section lists before they register, and leave the active tools alone", async () => {
		const listsLater = (pi: ExtensionAPI) => {
			pi.on("before_agent_start", (event) => {
				event.systemPromptOptions.sections.mcp_servers = "MCP servers whose tools are not declared to you. Call the tools of `codemode` servers from codemode scripts.\n- mcp__later (codemode): Comes later";
			});
		};
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), listsLater] });
		const setActiveTools = mock.method(testSession.session, "setActiveToolsByName");
		try {
			const { system } = await testSession.bash("true");
			assert.equal(serversSection(system), `${SECTION_INTRO}\n- later: Comes later`);
			assert.equal(setActiveTools.mock.callCount(), 0);
		} finally {
			setActiveTools.mock.restore();
			await testSession.dispose();
		}
	});

	test("leave no directory behind once the session ends", async () => {
		const tmp = await mkdtemp(join(tmpdir(), "shellmode-tmp-"));
		const env = { ...process.env };
		const commandDirs = async () => (await readdir(tmp)).filter((name) => name.startsWith("shellmode-commands-"));
		// os.tmpdir() reads TMPDIR, and TEMP and TMP on Windows.
		Object.assign(process.env, { TMPDIR: tmp, TEMP: tmp, TMP: tmp });
		try {
			const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools] });
			await testSession.declarations();
			assert.equal((await commandDirs()).length, 1);
			await testSession.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			// Pi prepares the loadout after the session ended, as when an extension's shutdown changes its tools.
			testSession.session.setActiveToolsByName(testSession.session.getActiveToolNames());
			assert.deepEqual(await commandDirs(), []);
			await testSession.dispose();
		} finally {
			for (const key of ["TMPDIR", "TEMP", "TMP"]) delete process.env[key];
			Object.assign(process.env, env);
			await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
		}
	});

	test("keep a run with no Shellmode shell active from waiting for them, or warning", async () => {
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension()], tools: ["read", "edit"], shellCommandPrefix: STALL });
		try {
			const ui = await recordUI(testSession.session);
			const started = performance.now();
			await testSession.declarations();
			assert.ok(performance.now() - started < 5000, "the run waited for the listing");
			assert.deepEqual(ui, { notices: [], errors: [] });
		} finally {
			await testSession.dispose();
		}
	});

	test("start no process while no Shellmode shell is active, and come once a run has one", async () => {
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools], defaultTools: ["read", "edit"] });
		const processes = watchProcesses();
		try {
			await recordUI(testSession.session);
			await testSession.declarations();
			assert.equal(processes.started(), 0);
			testSession.session.setActiveToolsByName([...testSession.session.getActiveToolNames(), "bash"]);
			const declared = await testSession.declarations();
			assert.match(declared.get("bash")?.description ?? "", /\nCommands:\n- internal \(1 tool\): Internal tools\n- docs \(2 tools\): Searches the docs$/);
		} finally {
			processes.restore();
			await testSession.dispose();
		}
	});

	test("show no warning when the session ends while the first run waits for them", async () => {
		let reached = () => {};
		const waiting = new Promise<void>((resolve) => {
			reached = resolve;
		});
		// Pi calls this handler, then Shellmode's, which waits for the listing that the prefix holds up.
		const before = (pi: ExtensionAPI) => {
			pi.on("before_agent_start", () => reached());
		};
		const testSession = await openSession({ extensionFactories: [before, createShellmodeExtension()], shellCommandPrefix: STALL });
		try {
			const ui = await recordUI(testSession.session);
			const run = testSession.declarations();
			await waiting;
			await new Promise((resolve) => setImmediate(resolve));
			await testSession.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			await run;
			assert.deepEqual(ui, { notices: [], errors: [] });
		} finally {
			await testSession.dispose();
		}
	});
});

describe("a namespace that every name it may take shadows", () => {
	let testSession: TestSession;
	let dir: string;
	const { PATH } = process.env;

	before(async () => {
		// Programs named `stuck`, `stuck-2` and on, past the last name the namespace tries.
		dir = await mkdtemp(join(tmpdir(), "shellmode-stuck-"));
		await mkdir(join(dir, "bin"));
		for (const program of ["stuck", ...Array.from({ length: 200 }, (_, index) => `stuck-${index + 2}`)]) await writeFile(join(dir, "bin", program), "#!/bin/sh\n");
		process.env.PATH = [join(dir, "bin"), PATH].join(delimiter);
		const stuck = (pi: ExtensionAPI) =>
			pi.registerTool({
				name: "stuck__probe",
				label: "probe",
				namespace: { name: "stuck" },
				exposure: "deferred",
				description: "Echo n.",
				parameters: Type.Object({ n: Type.Integer() }),
				execute: async (_id, { n }) => ({ content: [{ type: "text", text: `stuck: ${n}` }], details: undefined }),
			});
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), createToolSearchExtension(), stuck], tools: ["+tool_search"] });
	});

	after(async () => {
		await testSession?.dispose();
		process.env.PATH = PATH;
		await rm(dir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("gets no command, and tool_search, which still reaches its tools, stays declared", async () => {
		const declared = await testSession.declarations();
		assert.deepEqual([...declared.keys()].sort(), ["bash", "tool_search"]);
		assert.doesNotMatch(declared.get("bash")?.description ?? "", /Commands:/);
	});
});
