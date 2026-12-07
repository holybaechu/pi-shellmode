import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	BASH_SYNTAX,
	type CallOutcome,
	type CallTool,
	type CommandScope,
	describeShell,
	namespaceScope,
	type ParsedCommand,
	parseCommand,
	PWSH_SYNTAX,
	rewriteServersSection,
	runCommand,
	sectionServers,
	type ShellSyntax,
	splitTools,
	type ToolSpec,
	WINDOWS_POWERSHELL_SYNTAX,
} from "../src/command.ts";
import { readsStdin } from "../src/protocol.mjs";
// Pi does not export the renderer of the MCP extension's `mcp_servers` section, the text Shellmode rewrites, so the test
// reaches it by file.
import { renderServersSection } from "../node_modules/@earendil-works/pi-coding-agent/dist/extensions/mcp/index.js";

const probe: ToolSpec = {
	name: "probe",
	description: "Exercise every flag type.\nSecond line.",
	parameters: {
		type: "object",
		properties: {
			text: { type: "string", description: "Some text" },
			count: { type: "number" },
			limit: { type: "integer" },
			force: { type: "boolean" },
			options: { type: "object" },
			items: { type: "array" },
			either: { anyOf: [{ type: "string" }, { type: "number" }] },
		},
		required: ["text"],
	},
};
const upload: ToolSpec = {
	name: "upload",
	description: "Upload a file.",
	parameters: {
		type: "object",
		properties: { path: { type: "string" }, content: { type: "string" } },
		required: ["path", "content"],
	},
};
const excluded = ["read", "ls", "grep", "find", "edit", "write", "bash", "powershell", "codemode"].map(
	(name): ToolSpec => ({ name, description: `${name} tool`, parameters: { type: "object", properties: {} } }),
);
const tools = [probe, upload, ...excluded];
const NO_GUIDELINES = new Map<string, readonly string[]>();
/** `tool`'s scope in a session with no namespaces: Pi's excluded tools are left out. */
const toolScope = splitTools(tools, () => undefined, new Map());
const only = (...scoped: ToolSpec[]): CommandScope => ({ command: "tool", tools: scoped, commands: [] });

function parse(argv: string[], stdin?: string): ParsedCommand {
	return parseCommand(argv, stdin, toolScope);
}

function callArgs(command: ParsedCommand): Record<string, unknown> {
	assert.equal(command.kind, "call", JSON.stringify(command));
	return command.kind === "call" ? command.args : {};
}

function assertUsage(command: ParsedCommand, pattern: RegExp) {
	assert.equal(command.kind, "usage");
	if (command.kind === "usage") assert.match(command.message, pattern);
}

describe("parseCommand", () => {
	test("maps flags by schema type", () => {
		const args = callArgs(
			parse([
				"probe",
				"--text", "42",
				"--count", "1.5",
				"--limit", "3",
				"--force",
				"--options", '{"a":[1]}',
				"--items", '["x",2]',
				"--either", '"s"',
			]),
		);
		assert.deepEqual(args, { text: "42", count: 1.5, limit: 3, force: true, options: { a: [1] }, items: ["x", 2], either: "s" });
	});

	test("reads explicit booleans and leaves a bare boolean flag true", () => {
		assert.deepEqual(callArgs(parse(["probe", "--text", "t", "--force", "false"])), { text: "t", force: false });
		assert.deepEqual(callArgs(parse(["probe", "--force", "--text", "t"])), { force: true, text: "t" });
		assertUsage(parse(["probe", "--text", "t", "--force=yes"]), /--force expects true or false/);
	});

	test("accepts --key=value and keeps later equals signs in the value", () => {
		assert.deepEqual(callArgs(parse(["probe", "--text=a=b", "--count=-2"])), { text: "a=b", count: -2 });
	});

	test("rejects values that do not parse as their type", () => {
		assertUsage(parse(["probe", "--text", "t", "--count", "abc"]), /--count expects a number/);
		assertUsage(parse(["probe", "--text", "t", "--count="]), /--count expects a number/);
		assertUsage(parse(["probe", "--text", "t", "--items", "[1,"]), /--items expects JSON/);
	});

	test("rejects a fraction for an integer, and a number that is not finite", () => {
		assertUsage(parse(["probe", "--text", "t", "--limit", "1.5"]), /--limit expects an integer, got "1.5"/);
		for (const raw of ["Infinity", "-Infinity", "1e309"]) {
			assertUsage(parse(["probe", "--text", "t", "--count", raw]), /--count expects a number/);
			assertUsage(parse(["probe", "--text", "t", "--limit", raw]), /--limit expects an integer/);
		}
		assert.deepEqual(callArgs(parse(["probe", "--text", "t", "--limit", "2.0", "--count", "-0.5"])), { text: "t", limit: 2, count: -0.5 });
	});

	test("--help as a flag's value is the value, not a request for help", () => {
		assert.deepEqual(callArgs(parse(["upload", "--path", "out.txt", "--content", "--help"])), { path: "out.txt", content: "--help" });
		assert.deepEqual(callArgs(parse(["upload", "--path", "--help", "--content", "x"])), { path: "--help", content: "x" });
		assertUsage(parse(["upload", "--path", "out.txt", "--help"]), /unknown flag --help/);
	});

	test("reads every argument from stdin with -", () => {
		const stdin = JSON.stringify({ path: "a.txt", content: "line 1\nline 2" });
		assert.deepEqual(callArgs(parse(["upload", "-"], stdin)), { path: "a.txt", content: "line 1\nline 2" });
		assertUsage(parse(["upload", "-"], "not json"), /stdin is not valid JSON/);
		assertUsage(parse(["upload", "-"], "[1]"), /one JSON object/);
	});

	test("refuses to mix - with flags", () => {
		assertUsage(parse(["upload", "-", "--path", "a.txt"], '{"content":"x"}'), /cannot be mixed with flags/);
		assertUsage(parse(["upload", "--path", "a.txt", "-"], '{"content":"x"}'), /cannot be mixed with flags/);
	});

	test("takes - as a flag value when it follows a flag", () => {
		assert.deepEqual(callArgs(parse(["upload", "--path", "a.txt", "--content", "-"])), { path: "a.txt", content: "-" });
	});

	test("rejects unknown flags, repeated flags, and stray arguments", () => {
		assertUsage(parse(["upload", "--path", "a", "--content", "b", "--nope", "x"]), /unknown flag --nope/);
		assertUsage(parse(["upload", "--path", "a", "--path", "b", "--content", "c"]), /--path given more than once/);
		assertUsage(parse(["upload", "a.txt", "--content", "c"]), /unexpected argument "a\.txt"/);
		assertUsage(parse(["upload", "a.txt"], "text"), /unexpected argument "a\.txt"; pass arguments as --key value/);
		assertUsage(parse(["upload", "--path"]), /--path needs a value/);
	});

	test("checks required parameters before calling", () => {
		assertUsage(parse(["upload", "--path", "a.txt"]), /missing required --content/);
		assertUsage(parse(["upload", "-"], '{"path":"a.txt"}'), /missing required --content/);
	});

	test("treats excluded tools as unknown, Pi's file tools among them", () => {
		for (const { name } of excluded) assertUsage(parse([name]), /unknown tool/);
		assertUsage(parse(["bash", "--command", "ls"]), /unknown tool "bash"/);
		assertUsage(parse(["edit", "--path", "a.txt", "--edits", "[]"]), /unknown tool "edit"/);
		assertUsage(parse(["write", "a.txt"], "text"), /unknown tool "write"/);
	});

	test("--json before the name asks for structured output; after it, it is an unknown flag", () => {
		const command = parse(["--json", "upload", "--path", "a", "--content", "b"]);
		assert.equal(command.kind === "call" && command.json, true);
		assert.equal(callArgs(parse(["upload", "--path", "a", "--content", "b"])).path, "a");
		assertUsage(parse(["upload", "--path", "a", "--content", "b", "--json"]), /--json goes before the tool name/);
	});

	test("parses list, help, and usage forms", () => {
		assert.deepEqual(parse(["--list"]), { kind: "list" });
		assert.deepEqual(parse(["--help"]), { kind: "help" });
		assert.deepEqual(parse(["upload", "--help"]), { kind: "help", tool: upload });
		assertUsage(parse([]), /Usage:/);
		assertUsage(parse(["--json"]), /expected a tool name/);
		assertUsage(parse(["nosuch"]), /unknown tool "nosuch"/);
	});
});

describe("readsStdin", () => {
	test("is true for tool <name> -, with or without --json", () => {
		for (const argv of [["upload", "-"], ["--json", "upload", "-"]]) {
			assert.equal(readsStdin(argv), true, argv.join(" "));
		}
	});

	test("is false for flags-only calls, flag values, help, and other arguments", () => {
		const argvs = [
			["upload", "--path", "a.txt", "--content", "-"],
			["upload", "--path=a.txt"],
			["upload", "--help"],
			["upload", "-x"],
			["upload"],
			["upload", "a.txt"],
			["--json", "upload", "a.txt"],
			["upload", "a.txt", "b.txt"],
			["upload", "-", "--json"],
			["--list"],
			["--list", "extra"],
			["--foo", "bar"],
			["--json", "--foo", "bar"],
		];
		for (const argv of argvs) assert.equal(readsStdin(argv), false, argv.join(" "));
	});
});

describe("runCommand", () => {
	const runInBash = (command: ParsedCommand, scope: CommandScope, callTool: CallTool) => runCommand(command, scope, callTool, BASH_SYNTAX);
	const outcome = (result: CallOutcome["result"], isError = false): CallOutcome => ({ isError, result });

	test("prints text content to stdout, images as placeholders", async () => {
		const reply = await runInBash(parse(["upload", "--path", "a", "--content", "b"]), toolScope, async () =>
			outcome({ content: [{ type: "text", text: "wrote a" }, { type: "image", mimeType: "image/png" }] }),
		);
		assert.deepEqual(reply, { exitCode: 0, stdout: "wrote a\n[image omitted: image/png]\n", stderr: "" });
	});

	test("--json prints structuredContent when present, text otherwise", async () => {
		const command = parse(["--json", "upload", "--path", "a", "--content", "b"]);
		const structured = await runInBash(command, toolScope, async () =>
			outcome({ content: [{ type: "text", text: "wrote a" }], structuredContent: { bytes: 1 } }),
		);
		assert.equal(structured.stdout, '{"bytes":1}\n');
		const plain = await runInBash(command, toolScope, async () => outcome({ content: [{ type: "text", text: "wrote a" }] }));
		assert.equal(plain.stdout, "wrote a\n");
	});

	test("passes the parsed arguments to the tool and maps errors to exit 1 on stderr", async () => {
		const calls: unknown[] = [];
		const reply = await runInBash(parse(["upload", "--path", "a", "--content", "b"]), toolScope, async (name, args) => {
			calls.push([name, args]);
			return outcome({ content: [{ type: "text", text: "blocked" }] }, true);
		});
		assert.deepEqual(calls, [["upload", { path: "a", content: "b" }]]);
		assert.deepEqual(reply, { exitCode: 1, stdout: "", stderr: "blocked\n" });
	});

	test("usage errors exit 2 without calling the tool", async () => {
		let called = false;
		const reply = await runInBash(parse(["upload", "--nope", "x"]), toolScope, async () => {
			called = true;
			return outcome({ content: [] });
		});
		assert.equal(reply.exitCode, 2);
		assert.match(reply.stderr, /unknown flag --nope/);
		assert.equal(called, false);
	});

	test("--list prints each tool's flags and first description line, without excluded tools", async () => {
		const reply = await runInBash(parse(["--list"]), toolScope, async () => outcome({ content: [] }));
		assert.equal(
			reply.stdout,
			[
				"probe --text <str> [--count <num>] [--limit <int>] [--force] [--options <json>] [--items <json>] [--either <json>]: Exercise every flag type.",
				"upload --path <str> --content <str>: Upload a file.",
				"",
			].join("\n"),
		);
	});

	test("<name> --help lists flags from the schema", async () => {
		const reply = await runInBash(parse(["probe", "--help"]), toolScope, async () => outcome({ content: [] }));
		assert.match(reply.stdout, /--text <string> \(required\)  Some text/);
		assert.match(reply.stdout, /--count <number>\n/);
		assert.match(reply.stdout, /--options <object as JSON>/);
		assert.match(reply.stdout, /--either <value as JSON>/);
		assert.match(reply.stdout, /tool probe - <<'EOF'/);
	});

	test("<name> --help shows a JSON flag's nested schema, the only place a hidden tool's nested arguments show", async () => {
		const query = {
			type: "object",
			description: "What to find",
			properties: { recordId: { type: "number" }, direction: { const: "asc" } },
			required: ["recordId", "direction"],
		};
		const lookup: ToolSpec = { name: "lookup", description: "Look a record up.", parameters: { type: "object", properties: { query } } };
		const reply = await runInBash(parseCommand(["lookup", "--help"], undefined, only(lookup)), only(lookup), async () => outcome({ content: [] }));
		const { description: _description, ...shape } = query;
		assert.match(reply.stdout, /\n {2}--query <object as JSON> {2}What to find\n {6}(.*)\n/);
		assert.deepEqual(JSON.parse(/\n {6}(.*)\n/.exec(reply.stdout)?.[1] ?? ""), shape);
		const plain = await runInBash(parse(["probe", "--help"]), toolScope, async () => outcome({ content: [] }));
		assert.match(plain.stdout, /--options <object as JSON>\n {2}--items/);
	});

});

describe("describeShell with bash syntax", () => {
	test("appends the Shellmode section listing the callable tools", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", toolScope.tools, ["bash"], NO_GUIDELINES);
		assert.match(description, /^Run a command\.\n\nThis shell has a `tool` command/);
		assert.match(description, /\nTools:\n- probe --text <str> .*: Exercise every flag type\.\n- upload --path <str> --content <str>: Upload a file\.$/);
		assert.doesNotMatch(description, /^- (read|edit|write)\b/m);
	});

	test("gives each tool its flags: required first, optional in brackets, typed placeholders", () => {
		const log: ToolSpec = {
			name: "get_log",
			description: "Read a job's log.\nPages hold 1,000 lines.",
			parameters: {
				type: "object",
				properties: {
					offset: { type: "integer" },
					run_id: { type: "integer" },
					verbose: { type: "boolean" },
					scale: { type: "number" },
					job: { type: "string" },
					status: { type: "string", enum: ["success", "failure", "cancelled"] },
					order: { type: "string", enum: ["newest-first", "oldest-first", "most-failures-first"] },
					filter: { type: "object" },
					ids: { type: "array" },
					either: { anyOf: [{ type: "string" }, { type: "number" }] },
				},
				required: ["run_id", "job"],
			},
		};
		const lines = describeShell(BASH_SYNTAX, "Run a command.", [log], ["bash"], NO_GUIDELINES).split("\n");
		assert.equal(
			lines.at(-1),
			"- get_log --run_id <int> --job <str> [--offset <int>] [--verbose] [--scale <num>] [--status <success|failure|cancelled>] [--order <str>] [--filter <json>] [--ids <json>] [--either <json>]: Read a job's log.",
		);
	});

	test("shows an undeclared tool's guidelines under its line", () => {
		const guidelines = new Map([["probe", ["Call probe once per file.", "  ", "  Prefer --text over --options.  "]]]);
		const description = describeShell(BASH_SYNTAX, "Run a command.", toolScope.tools, ["bash"], guidelines);
		const listing = description.split("\n").slice(-4);
		assert.match(listing[0]!, /^- probe --text <str> .*: Exercise every flag type\.$/);
		assert.deepEqual(listing.slice(1), ["  - Call probe once per file.", "  - Prefer --text over --options.", "- upload --path <str> --content <str>: Upload a file."]);
	});

	test("leaves out the guidelines of declared tools, which the system prompt has", () => {
		const guidelines = new Map([["probe", ["Call probe once per file."]]]);
		const description = describeShell(BASH_SYNTAX, "Run a command.", [probe, upload], ["bash", "probe"], guidelines);
		assert.doesNotMatch(description, /^ {2}- /m);
	});

	test("leaves the description alone when tool has nothing to call", () => {
		const { tools: none } = splitTools(excluded, () => undefined, new Map());
		assert.equal(describeShell(BASH_SYNTAX, "Run a command.", none, ["bash"], NO_GUIDELINES), "Run a command.");
	});

	test("gives each namespace's command one line after the tools, with its count and description", () => {
		const groups = [{ name: "ci", description: "CI for this repository\nGitHub Actions", count: 5 }, { name: "wiki", count: 1 }];
		const lines = describeShell(BASH_SYNTAX, "Run a command.", [upload], ["bash"], NO_GUIDELINES, groups).split("\n");
		assert.deepEqual(lines.slice(-5), [
			"Tools:",
			"- upload --path <str> --content <str>: Upload a file.",
			"Each namespace below is a command that works like `tool`: `<command> --list` lists its tools with their flags, and `<command> <tool> --key value` runs one.",
			"- ci (5 tools): CI for this repository",
			"- wiki (1 tool)",
		]);
	});

	test("teaches the namespaces' commands, not `tool`, when only namespaces have tools", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", [], ["bash"], NO_GUIDELINES, [{ name: "ci", count: 2 }]);
		assert.equal(
			description,
			[
				"Run a command.",
				"",
				"Each command below runs the tools of one namespace, such as an MCP server, so tool calls mix with pipes, loops, and other CLIs.",
				"- `<command> <tool> --key value` or `--key=value`, with the flags `<command> --list` lists. `<json>` takes JSON, and a bare boolean flag means true.",
				"- `<command> <tool> - <<'EOF'` followed by one JSON object of all arguments and `EOF`: use it for nested values. It cannot be mixed with flags.",
				"- `<command> --json <tool> ...` prints the tool's structured output as JSON when it has one. `<command> <tool> --help` describes a tool and its flags.",
				"- Output goes to stdout and errors to stderr. Exit codes: 0 ok, 1 the tool failed or was blocked, 2 usage error (nothing ran), 3 bridge unavailable. A command only works while this bash call runs, so background jobs that outlive the call get 3.",
				"- Run independent calls in parallel with `&` and `wait`, or `xargs -P`.",
				"Commands:",
				"- ci (2 tools)",
			].join("\n"),
		);
	});
});

describe("splitTools", () => {
	const ns = (name: string): ToolSpec => ({ name, description: `${name} tool`, parameters: { type: "object", properties: {} } });
	const namespaceOf = (name: string) => /^(mcp__[^_]+(?:_[^_]+)*?)__/.exec(name)?.[1];

	test("moves a namespace's tools to its command under their leaf names, and leaves tool the rest", () => {
		const tool = splitTools([upload, ns("mcp__zapier__find_files"), ns("mcp__zapier__send")], namespaceOf, new Map([["mcp__zapier", "zapier"]]));
		assert.deepEqual(tool.tools, [upload]);
		assert.deepEqual(
			tool.commands.map(({ command, namespace, tools }) => [command, namespace, tools.map(({ leaf, tool }) => [leaf, tool.name])]),
			[["zapier", "mcp__zapier", [["find_files", "mcp__zapier__find_files"], ["send", "mcp__zapier__send"]]]],
		);
		assert.deepEqual(namespaceScope(tool.commands[0]!).tools.map(({ name }) => name), ["find_files", "send"]);
	});

	test("leaves out Pi's excluded tools by their full names, so a server's write tool stays", () => {
		const tool = splitTools([...excluded, ns("mcp__fs__write")], namespaceOf, new Map([["mcp__fs", "fs"]]));
		assert.deepEqual(tool.tools, []);
		assert.deepEqual(namespaceScope(tool.commands[0]!).tools.map(({ name }) => name), ["write"]);
	});

	test("keeps a tool's full name when its leaf is empty or starts with -, which no command could run", () => {
		const tool = splitTools([ns("mcp__ci__"), ns("mcp__ci__-x"), ns("mcp__ci__run")], namespaceOf, new Map([["mcp__ci", "ci"]]));
		assert.deepEqual(namespaceScope(tool.commands[0]!).tools.map(({ name }) => name), ["mcp__ci__", "mcp__ci__-x", "run"]);
	});

	test("ends when two tools have the same name", () => {
		const tool = splitTools([ns("mcp__ci__run"), ns("mcp__ci__run")], namespaceOf, new Map([["mcp__ci", "ci"]]));
		assert.deepEqual(namespaceScope(tool.commands[0]!).tools.map(({ name }) => name), ["mcp__ci__run", "mcp__ci__run"]);
	});

	test("gives a namespace without a command no command, and a command without tools an empty one", () => {
		const tool = splitTools([ns("mcp__wiki__read")], namespaceOf, new Map([["mcp__ci", "ci"]]));
		assert.deepEqual(tool.tools, []);
		assert.deepEqual(tool.commands, [{ command: "ci", namespace: "mcp__ci", tools: [] }]);
	});
});

describe("a namespace's command", () => {
	const scope = namespaceScope({ command: "zapier", namespace: "mcp__zapier", tools: [{ leaf: "upload", tool: { ...upload, name: "mcp__zapier__upload" } }] });
	const run = (argv: string[]) => runCommand(parseCommand(argv, undefined, scope), scope, async () => ({ isError: false, result: { content: [] } }), BASH_SYNTAX);

	test("names itself in its usage, help and errors", async () => {
		assert.equal(
			(await run([])).stderr,
			[
				"Usage:",
				"  zapier [--json] <name> [--key value | --key=value]...",
				"  zapier [--json] <name> -        all arguments as one JSON object on stdin",
				"  zapier <name> --help            the tool's flags",
				"  zapier --list                   callable tools, with their flags",
				"",
			].join("\n"),
		);
		const help = (await run(["upload", "--help"])).stdout;
		assert.match(help, /\nUsage: zapier \[--json\] upload \[flags\]\n/);
		assert.match(help, /`zapier upload - <<'EOF'`\n$/);
		assert.equal((await run(["nosuch"])).stderr, 'unknown tool "nosuch". Run zapier --list\n');
		assert.equal((await run(["upload", "--nope", "x"])).stderr, "upload: unknown flag --nope. Run zapier upload --help\n");
		assert.equal((await run(["upload", "--path", "a", "--content", "b", "--json"])).stderr, "--json goes before the tool name: zapier --json <name> ...\n");
	});

	test("lists its tools by their leaf names", async () => {
		assert.equal((await run(["--list"])).stdout, "upload --path <str> --content <str>: Upload a file.\n");
	});

	test("lists each tool's guidelines under its line", async () => {
		const guided = namespaceScope({ command: "zapier", namespace: "mcp__zapier", tools: [{ leaf: "upload", tool: { ...upload, name: "mcp__zapier__upload" } }] }, () => ["Use absolute paths.", " "]);
		const reply = await runCommand(parseCommand(["--list"], undefined, guided), guided, async () => ({ isError: false, result: { content: [] } }), BASH_SYNTAX);
		assert.equal(reply.stdout, "upload --path <str> --content <str>: Upload a file.\n  - Use absolute paths.\n");
	});

	test("gets one line in tool --list, after tool's own tools", async () => {
		const tool = splitTools([upload, { ...upload, name: "mcp__zapier__upload" }, { ...probe, name: "mcp__zapier__probe" }, { ...probe, name: "mcp__ci__probe" }], (name) => /^mcp__[a-z]+/.exec(name)?.[0], new Map([["mcp__zapier", "zapier"], ["mcp__ci", "ci"], ["mcp__wiki", "wiki"]]));
		const reply = await runCommand(parseCommand(["--list"], undefined, tool), tool, async () => ({ isError: false, result: { content: [] } }), BASH_SYNTAX);
		assert.deepEqual(reply.stdout.split("\n"), [
			"upload --path <str> --content <str>: Upload a file.",
			"zapier: 2 tools. zapier --list lists them",
			"ci: 1 tool. ci --list lists it",
			"",
		]);
	});
});

describe("rewriteServersSection", () => {
	const server = (name: string, exposure: "codemode" | "deferred", description?: string) => ({
		entry: { name, source: "test", config: { command: "server", exposure, ...(description && { description }) } },
	});

	const commandOf = (namespace: string) => namespace.replace(/^mcp__/, "");

	test("names each codemode and tool_search server by its command, says how to run one, and keeps the descriptions", () => {
		const section = renderServersSection([server("docs", "codemode", "Product docs"), server("git", "deferred", "Git history")]) ?? "";
		assert.match(section, /`codemode`.*`tool_search`/);
		assert.equal(
			rewriteServersSection(section, (namespace) => (namespace === "mcp__git" ? "mcp-git" : commandOf(namespace))),
			[
				"MCP servers whose tools are not declared to you. Each server below is a shell command: `<server> --list` lists its tools with their flags, `<server> <tool> --key value` runs one, and `<server> <tool> --help` describes it.",
				"- docs: Product docs",
				"- mcp-git: Git history",
			].join("\n"),
		);
	});

	test("finds the servers past the section's limit with tool --list", () => {
		const servers = Array.from({ length: 200 }, (_, index) => server(`server_${index}`, "deferred"));
		const lines = rewriteServersSection(renderServersSection(servers) ?? "", commandOf).split("\n");
		assert.match(lines[0]!, /`<server> <tool> --help` describes it\.$/);
		assert.match(lines.at(-1)!, /^- … \d+ more servers; find their tools with `tool --list`$/);
		assert.ok(lines.slice(1, -1).every((line) => /^- server_\d+$/.test(line)), lines.join("\n"));
	});

	test("leaves a server without a command, and what Pi says of codemode and tool_search, as Pi wrote them", () => {
		const section = renderServersSection([server("docs", "codemode", "Product docs"), server("git", "deferred", "Git history")]) ?? "";
		assert.equal(rewriteServersSection(section, (namespace) => (namespace === "mcp__docs" ? "docs" : undefined)), section.replace(/^- mcp__docs \(codemode\)/m, "- docs"));
		const many = renderServersSection(Array.from({ length: 200 }, (_, index) => server(`server_${index}`, "deferred"))) ?? "";
		const rewritten = rewriteServersSection(many, (namespace) => (namespace === "mcp__server_0" ? undefined : commandOf(namespace)));
		assert.equal(rewritten.split("\n")[0], many.split("\n")[0]);
		assert.match(rewritten, /\n- … \d+ more servers; find their tools with searchTools\(\)$/);
	});

	test("leaves text it does not know alone, such as a server description that quotes the section", () => {
		const text = "Servers you can reach.\n- mcp__ci (remote): CI runs";
		assert.equal(rewriteServersSection(text, commandOf), text);
		const quoting = renderServersSection([server("docs", "deferred", "Docs; find their tools with searchTools()")]) ?? "";
		assert.match(rewriteServersSection(quoting, commandOf), /\n- docs: Docs; find their tools with searchTools\(\)$/);
	});

	test("sectionServers finds each listed server's namespace", () => {
		const section = renderServersSection([server("docs", "codemode"), server("ci-runs", "deferred")]) ?? "";
		assert.deepEqual(sectionServers(section), [{ namespace: "mcp__ci_runs" }, { namespace: "mcp__docs" }]);
	});
});

describe("describeShell with PowerShell syntax", () => {
	test("writes the section in PowerShell: here-strings, $LASTEXITCODE, and no bash syntax", () => {
		const description = describeShell(PWSH_SYNTAX, "Run a command.", [upload], ["powershell"], NO_GUIDELINES, [{ name: "ci", count: 2 }]);
		assert.match(description, /^- A here-string piped to `tool <name> -`, holding one JSON object of all arguments: /m);
		assert.match(description, /`\$LASTEXITCODE` holds the exit code: 0 ok, .* while this powershell call runs/);
		assert.match(description, /^Each namespace below is a command that works like `tool`/m);
		assert.doesNotMatch(description, /<<'EOF'|^EOF$|this bash call|xargs|`&` and `wait`|grep/m);
	});

	test("names the parallel form of the PowerShell that runs", () => {
		const parallel = (syntax: ShellSyntax) => /^- Run independent calls in parallel with (.*)\.$/m.exec(describeShell(syntax, "", [upload], [], NO_GUIDELINES))?.[1];
		assert.equal(parallel(PWSH_SYNTAX), "`ForEach-Object -Parallel`");
		assert.equal(
			parallel(WINDOWS_POWERSHELL_SYNTAX),
			"`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
		);
		assert.equal(parallel(BASH_SYNTAX), "`&` and `wait`, or `xargs -P`");
	});

	test("tool <name> --help shows stdin as a here-string", async () => {
		const reply = await runCommand(parseCommand(["upload", "--help"], undefined, only(upload)), only(upload), async () => ({ isError: false, result: { content: [] } }), PWSH_SYNTAX);
		assert.match(reply.stdout, /\nOr pass every argument as one JSON object on stdin: a here-string piped to `tool upload -`\n$/);
		assert.doesNotMatch(reply.stdout, /<<'EOF'/);
	});
});
