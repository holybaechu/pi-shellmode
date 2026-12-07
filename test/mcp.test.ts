// Pi's MCP extension with real stdio servers: each server runs through the command, such as `shellmode demo upper --text hi`.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { createCodemodeExtension, createToolSearchExtension, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension } from "../src/index.ts";
import { mcpExtension, mcpServer, openSession, type ShellResult, type TestSession } from "./session.ts";

const SECTION_INTRO =
	"MCP servers whose tools are not declared to you. Each server below is a group of the `shellmode` shell command: `shellmode <server> --list` lists its tools with their flags, `shellmode <server> <tool> --key value` runs one, and `shellmode <server> <tool> --help` describes it.";

/** The `mcp_servers` section of a request's system prompt. */
function serversSection(system: string): string | undefined {
	return /<mcp_servers>\n([^]*?)\n<\/mcp_servers>/.exec(system)?.[1];
}

/** Watches every way Node starts a process, until `restore`. */
function watchProcesses() {
	const starts = (["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"] as const).map((method) => mock.method(childProcess, method));
	syncBuiltinESMExports();
	return {
		/** How many processes started. */
		started: () => starts.reduce((sum, start) => sum + start.mock.callCount(), 0),
		restore() {
			for (const start of starts) start.mock.restore();
			syncBuiltinESMExports();
		},
	};
}

/** A tool of no namespace, or of `namespace`, that echoes n. */
function probe(name: string, namespace?: { name: string; aliases?: string[]; description?: string }) {
	return (pi: ExtensionAPI) =>
		pi.registerTool({
			name,
			label: "probe",
			namespace,
			description: "Echo n.",
			parameters: Type.Object({ n: Type.Integer() }),
			execute: async (_id, { n }) => ({ content: [{ type: "text", text: `${name}: ${n}` }], details: undefined }),
		});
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
			// The server connects two seconds after it starts, well after the first call starts.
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
			first = await testSession.bash("shellmode demo upper --text hi");
		});

		after(async () => {
			await testSession?.dispose();
			await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
		});

		test("shellmode <server> runs its tools, and the first call waits for the server to connect", async () => {
			assert.equal(connectedAtFirstCall, false);
			assert.doesNotMatch(first.declared.get("bash")?.description ?? "", /demo/);
			assert.equal(first.isError, false, first.output);
			assert.equal(first.output, "HI\n");
			const { output, isError } = await testSession.bash("shellmode demo echo --text hi && shellmode demo echo --text null && shellmode demo echo");
			assert.equal(isError, false, output);
			assert.equal(output, "echo: hi\necho: null\necho: null\n");
		});

		test("requests declare bash alone, whose description gives the server one line", async () => {
			const { declared } = await testSession.bash("true");
			assert.deepEqual([...declared.keys()], ["bash"]);
			assert.match(declared.get("bash")?.description ?? "", /\n\nThis shell has a `shellmode` command [^]*\nGroups:\n- demo \(2 tools\): Echoes text back$/);
		});

		test("the mcp_servers section the model receives names the server, from the first request on", async () => {
			const { system } = await testSession.bash("true");
			for (const prompt of [first.system, system]) assert.equal(serversSection(prompt), `${SECTION_INTRO}\n- demo: Echoes text back`);
		});

		test("shellmode <server> --list lists the server's tools by their own names, and --help names the server", async () => {
			const list = await testSession.bash("shellmode demo --list");
			assert.equal(list.output, "echo [--text <str>]: Echo text back\nupper --text <str>: Upper-case text\n");
			const usage = await testSession.bash("shellmode demo --help");
			assert.match(usage.output, /^Usage:\n {2}shellmode demo \[--json\] <tool> \[--key value \| --key=value\]\.\.\.\n/);
			const help = await testSession.bash("shellmode demo upper --help");
			assert.equal(
				help.output,
				"Upper-case text\n\nUsage: shellmode demo [--json] upper [flags]\nFlags:\n  --text <string> (required)\nOr pass every argument as one JSON object on stdin: `shellmode demo upper - <<'EOF'`\n",
			);
		});

		test("shellmode <server> <tool> - reads every argument as JSON on stdin", async () => {
			const { output, isError } = await testSession.bash(`shellmode demo upper - <<'EOF'\n{"text": "a \\"quoted\\" word"}\nEOF`);
			assert.equal(isError, false, output);
			assert.equal(output, 'A "QUOTED" WORD\n');
		});

		test("shellmode --list lists the server's group, and Pi's full tool name is no group", async () => {
			const list = await testSession.bash("shellmode --list");
			assert.equal(list.output, "demo: 2 tools. shellmode demo --list lists them\n");
			const { output } = await testSession.bash('shellmode mcp__demo__upper --text hi\necho "exit=$?"');
			assert.equal(output, 'unknown group "mcp__demo__upper"\nGroups: demo\nexit=2\n');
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

	test("the bash description, the mcp_servers section, and the calls' output stay as test/fixtures/zapier.bash.description.txt and this test pin them", async () => {
		const description = await readFile(new URL("./fixtures/zapier.bash.description.txt", import.meta.url), "utf8");
		const section = `${SECTION_INTRO}\n- zapier: Echoes text back`;
		const calls = [
			["shellmode zapier --list", "echo [--text <str>]: Echo text back\nupper --text <str>: Upper-case text\n"],
			[
				"shellmode zapier echo --help",
				"Echo text back\n\nUsage: shellmode zapier [--json] echo [flags]\nFlags:\n  --text <string>  Text to echo\nOr pass every argument as one JSON object on stdin: `shellmode zapier echo - <<'EOF'`\n",
			],
			["shellmode zapier echo --text cash", "echo: cash\n"],
			[
				"shellmode zapier upper --help",
				"Upper-case text\n\nUsage: shellmode zapier [--json] upper [flags]\nFlags:\n  --text <string> (required)\nOr pass every argument as one JSON object on stdin: `shellmode zapier upper - <<'EOF'`\n",
			],
			["shellmode zapier upper --text hi", "HI\n"],
			["shellmode --list", "zapier: 2 tools. shellmode zapier --list lists them\n"],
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

describe("MCP servers named tools, config, and like a tool", () => {
	let testSession: TestSession;
	let logDir: string;

	before(async () => {
		logDir = await mkdtemp(join(tmpdir(), "shellmode-taken-"));
		// `tools` is the group of the tools of no namespace, `config` a word of Pi's CLI, and `probe` a tool's name.
		testSession = await openSession({
			extensionFactories: [
				createShellmodeExtension(),
				createToolSearchExtension(),
				probe("probe"),
				mcpServer("tools", "deferred"),
				mcpServer("config", "deferred"),
				mcpServer("probe", "deferred"),
				mcpExtension(join(logDir, "mcp.log")),
			],
		});
		await testSession.session.bindExtensions({});
	});

	after(async () => {
		await testSession?.dispose();
		await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("tools takes Pi's namespace name, and the others keep their own", async () => {
		const { output, isError, system } = await testSession.bash("shellmode mcp__tools upper --text a && shellmode config upper --text b && shellmode probe upper --text c && shellmode tools probe --n 1");
		assert.equal(isError, false, output);
		assert.equal(output, "A\nB\nC\nprobe: 1\n");
		assert.equal(serversSection(system), `${SECTION_INTRO}\n- config: Echoes text back\n- probe: Echoes text back\n- mcp__tools: Echoes text back`);
		// The servers' groups list in the order they connect.
		const [tools, ...servers] = (await testSession.bash("shellmode --list")).output.trim().split("\n");
		assert.equal(tools, "tools: 1 tool. shellmode tools --list lists it");
		assert.deepEqual(servers.sort(), [
			"config: 2 tools. shellmode config --list lists them",
			"mcp__tools: 2 tools. shellmode mcp__tools --list lists them",
			"probe: 2 tools. shellmode probe --list lists them",
		]);
	});
});

describe("a namespace aliased docs and a server named docs", () => {
	let testSession: TestSession;
	let logDir: string;

	before(async () => {
		logDir = await mkdtemp(join(tmpdir(), "shellmode-docs-"));
		// Pi prepares the first request's loadout before it writes the mcp_servers section that lists the server.
		testSession = await openSession({
			extensionFactories: [
				createShellmodeExtension(),
				createToolSearchExtension(),
				probe("docs_ns__probe", { name: "docs_ns", aliases: ["docs"], description: "Docs tools" }),
				mcpServer("docs", "deferred", 2000),
				mcpExtension(join(logDir, "mcp.log")),
			],
		});
		await testSession.session.bindExtensions({});
	});

	after(async () => {
		await testSession?.dispose();
		await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("keep the groups the first request names, in its calls and every later one", async () => {
		const first = await testSession.bash("shellmode docs probe --n 1 && shellmode mcp__docs upper --text hi");
		assert.equal(first.output, "docs_ns__probe: 1\nHI\n");
		assert.match(first.declared.get("bash")?.description ?? "", /\nGroups:\n- docs \(1 tool\): Docs tools$/);
		assert.equal(serversSection(first.system), `${SECTION_INTRO}\n- mcp__docs: Echoes text back`);
		const later = await testSession.bash("shellmode docs probe --n 2 && shellmode --list");
		assert.equal(later.output, "docs_ns__probe: 2\ndocs: 1 tool. shellmode docs --list lists it\nmcp__docs: 2 tools. shellmode mcp__docs --list lists them\n");
		assert.match(later.declared.get("bash")?.description ?? "", /\nGroups:\n- docs \(1 tool\): Docs tools\n- mcp__docs \(2 tools\): Echoes text back$/);
		assert.equal(serversSection(later.system), `${SECTION_INTRO}\n- mcp__docs: Echoes text back`);
	});
});

describe("a namespace that registers later and wants a group's name", () => {
	test("leaves that group its name, and takes Pi's namespace name", async () => {
		let api: ExtensionAPI | undefined;
		const keepApi = (pi: ExtensionAPI) => {
			api = pi;
		};
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), probe("tickets_ns__probe", { name: "tickets_ns", aliases: ["tickets"] }), keepApi] });
		try {
			assert.equal((await testSession.bash("shellmode tickets probe --n 1")).output, "tickets_ns__probe: 1\n");
			assert.ok(api);
			probe("late_ns__probe", { name: "late_ns", aliases: ["tickets"] })(api);
			testSession.session.setActiveToolsByName(testSession.session.getActiveToolNames());
			const { output, declared } = await testSession.bash("shellmode tickets probe --n 2 && shellmode late_ns probe --n 3");
			assert.equal(output, "tickets_ns__probe: 2\nlate_ns__probe: 3\n");
			assert.match(declared.get("bash")?.description ?? "", /\nGroups:\n- tickets \(1 tool\)\n- late_ns \(1 tool\)$/);
		} finally {
			await testSession.dispose();
		}
	});
});

/** The servers that namespaces of one tool each get, in the order given, in a session with bash alone. */
async function serversOf(namespaces: readonly string[]) {
	const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), ...namespaces.map((namespace) => probe(`${namespace}__probe`, { name: namespace, description: "Echoes n" }))] });
	try {
		const description = (await testSession.declarations()).get("bash")?.description ?? "";
		return [...description.matchAll(/^- (\S+) \(1 tool\)/gm)].map(([, server]) => server);
	} finally {
		await testSession.dispose();
	}
}

describe("namespaces named like a shell's commands", () => {
	test("take their own names, as the shell never runs them", async () => {
		assert.deepEqual(await serversOf(["find", "mcp__Get-Item", "mcp__open-meteo", "test"]), ["find", "Get-Item", "open-meteo", "test"]);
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

	test("the first request's bash description gives the server one line, and does not declare its tools", async () => {
		const { output, isError, declared } = await testSession.bash("shellmode demo upper --text hi");
		assert.equal(isError, false, output);
		assert.equal(output, "HI\n");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.match(declared.get("bash")?.description ?? "", /\nGroups:\n- demo \(2 tools\): Echoes text back$/);
	});
});

describe("the command typed in another case", { skip: !["win32", "darwin"].includes(process.platform) && "file names here tell case apart" }, () => {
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
		const { output, isError } = await testSession.bash("SHELLMODE demo upper --text hi");
		assert.equal(isError, false, output);
		assert.equal(output, "HI\n");
	});
});

/** Tools of two namespaces: `_internal`, and `docs`, in which two tools are named `search`. */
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
				setTimeout(() => probe("late__probe", { name: "late" })(pi), 200);
			});
		};
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), late] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("is a server from then on, in that call too", async () => {
		const { output } = await testSession.bash("sleep 1; shellmode late --list");
		assert.equal(output, "probe --n <int>: Echo n.\n");
		const next = await testSession.bash("shellmode late probe --n 1");
		assert.equal(next.output, "late__probe: 1\n");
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

	test("a namespace is a server under its own name, and a hidden tool's guidelines show in its --list and --help", async () => {
		const { output, isError, declared } = await testSession.bash("shellmode _internal probe --n 1");
		assert.equal(isError, false, output);
		assert.equal(output, "probe: 1\n");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.match(declared.get("bash")?.description ?? "", /\nGroups:\n- _internal \(1 tool\): Internal tools\n- docs \(2 tools\): Searches the docs$/);
		const list = await testSession.bash("shellmode _internal --list");
		assert.equal(list.output, "probe --n <int>: Echo n.\n  - Pass n as a whole number.\n");
		const help = await testSession.bash("shellmode _internal probe --help");
		assert.equal(
			help.output,
			"Echo n.\n- Pass n as a whole number.\n\nUsage: shellmode _internal [--json] probe [flags]\nFlags:\n  --n <integer> (required)\nOr pass every argument as one JSON object on stdin: `shellmode _internal probe - <<'EOF'`\n",
		);
	});

	test("two tools that share a name in their namespace keep their full names, and each runs itself", async () => {
		const list = await testSession.bash("shellmode docs --list");
		assert.equal(list.output, "docs__search --q <str>: Search by query.\nsearch --n <int>: Search by number.\n");
		const { output, isError } = await testSession.bash("shellmode docs docs__search --q x && shellmode docs search --n 2");
		assert.equal(isError, false, output);
		assert.equal(output, "docs__search: x\nsearch: 2\n");
	});
});

describe("a session's servers", () => {
	test("include a namespace that registers later, and naming them starts no process", async () => {
		let api: ExtensionAPI | undefined;
		const keepApi = (pi: ExtensionAPI) => {
			api = pi;
		};
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools, keepApi] });
		const processes = watchProcesses();
		try {
			await testSession.declarations();
			assert.ok(api);
			probe("late__probe", { name: "late", description: "Late tools" })(api);
			testSession.session.setActiveToolsByName(testSession.session.getActiveToolNames());
			const declared = await testSession.declarations();
			assert.match(declared.get("bash")?.description ?? "", /\n- late \(1 tool\): Late tools$/);
			assert.equal(processes.started(), 0);
			// What the watch sees: a shell call starts its shell.
			assert.equal((await testSession.bash("shellmode late probe --n 1")).output, "late__probe: 1\n");
			assert.ok(processes.started() > 0);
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
		const shimDirs = async () => (await readdir(tmp)).filter((name) => name.startsWith("shellmode-bin-"));
		// os.tmpdir() reads TMPDIR, and TEMP and TMP on Windows.
		Object.assign(process.env, { TMPDIR: tmp, TEMP: tmp, TMP: tmp });
		try {
			const testSession = await openSession({ extensionFactories: [createShellmodeExtension(), namespacedTools] });
			await testSession.declarations();
			assert.deepEqual(await shimDirs(), []);
			await testSession.bash("shellmode docs search --n 1");
			assert.equal((await shimDirs()).length, 1);
			await testSession.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			assert.deepEqual(await shimDirs(), []);
			await testSession.dispose();
		} finally {
			for (const key of ["TMPDIR", "TEMP", "TMP"]) delete process.env[key];
			Object.assign(process.env, env);
			await rm(tmp, { recursive: true, force: true, maxRetries: 5 });
		}
	});
});

describe("a namespace whose own name and namespace name are tools", () => {
	let testSession: TestSession;

	before(async () => {
		const deferred = (namespace: string) => (pi: ExtensionAPI) =>
			pi.registerTool({
				name: `${namespace}__probe`,
				label: "probe",
				namespace: { name: namespace },
				exposure: "deferred",
				description: "Echo n.",
				parameters: Type.Object({ n: Type.Integer() }),
				execute: async (_id, { n }) => ({ content: [{ type: "text", text: `${namespace}: ${n}` }], details: undefined }),
			});
		testSession = await openSession({
			extensionFactories: [createShellmodeExtension(), createToolSearchExtension(), deferred("config"), deferred("tools")],
			tools: ["+tool_search"],
		});
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("is no group, and tool_search, which still reaches its tools, stays declared", async () => {
		const declared = await testSession.declarations();
		assert.deepEqual([...declared.keys()].sort(), ["bash", "tool_search"]);
		assert.match(declared.get("bash")?.description ?? "", /\nGroups:\n- config \(1 tool\)$/);
	});
});
