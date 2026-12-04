import assert from "node:assert/strict";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, test } from "node:test";
import {
	BASH_SYNTAX,
	type CallOutcome,
	type CallTool,
	describeShell,
	type ParsedCommand,
	parseCommand,
	PWSH_SYNTAX,
	rebaseFilePath,
	rewriteServersSection,
	runCommand,
	type ShellSyntax,
	type ToolSpec,
	WINDOWS_POWERSHELL_SYNTAX,
} from "../src/command.ts";
import { readsStdin } from "../src/protocol.mjs";
// Pi does not export its path resolver, so the test reaches it by file. It is the reference for where a path lands.
import { resolveToCwd } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/tools/path-utils.js";
// Likewise the renderer of the MCP extension's `mcp_servers` section, the text Shellmode rewrites.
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
const write: ToolSpec = {
	name: "write",
	description: "Write a file.",
	parameters: {
		type: "object",
		properties: { path: { type: "string" }, content: { type: "string" } },
		required: ["path", "content"],
	},
};
const edit: ToolSpec = {
	name: "edit",
	description: "Edit a file.",
	parameters: {
		type: "object",
		properties: { path: { type: "string" }, edits: { type: "array" } },
		required: ["path", "edits"],
	},
};
const excluded = ["read", "ls", "grep", "find", "bash", "powershell", "codemode"].map(
	(name): ToolSpec => ({ name, description: `${name} tool`, parameters: { type: "object", properties: {} } }),
);
const tools = [probe, write, ...excluded];
const NO_GUIDELINES = new Map<string, readonly string[]>();

function parse(argv: string[], stdin?: string): ParsedCommand {
	return parseCommand(argv, stdin, tools);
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
		assert.deepEqual(callArgs(parse(["write", "--path", "out.txt", "--content", "--help"])), { path: "out.txt", content: "--help" });
		assert.deepEqual(callArgs(parse(["write", "--path", "--help", "--content", "x"])), { path: "--help", content: "x" });
		assertUsage(parse(["write", "--path", "out.txt", "--help"]), /unknown flag --help/);
	});

	test("reads every argument from stdin with -", () => {
		const stdin = JSON.stringify({ path: "a.txt", content: "line 1\nline 2" });
		assert.deepEqual(callArgs(parse(["write", "-"], stdin)), { path: "a.txt", content: "line 1\nline 2" });
		assertUsage(parse(["write", "-"], "not json"), /stdin is not valid JSON/);
		assertUsage(parse(["write", "-"], "[1]"), /one JSON object/);
	});

	test("refuses to mix - with flags", () => {
		assertUsage(parse(["write", "-", "--path", "a.txt"], '{"content":"x"}'), /cannot be mixed with flags/);
		assertUsage(parse(["write", "--path", "a.txt", "-"], '{"content":"x"}'), /cannot be mixed with flags/);
	});

	test("takes - as a flag value when it follows a flag", () => {
		assert.deepEqual(callArgs(parse(["write", "--path", "a.txt", "--content", "-"])), { path: "a.txt", content: "-" });
	});

	test("rejects unknown flags, repeated flags, and stray arguments", () => {
		assertUsage(parse(["write", "--path", "a", "--content", "b", "--nope", "x"]), /unknown flag --nope/);
		assertUsage(parse(["write", "--path", "a", "--path", "b", "--content", "c"]), /--path given more than once/);
		assertUsage(parse(["write", "a.txt", "--content", "c"]), /unexpected argument "a.txt"/);
		assertUsage(parse(["write", "--path"]), /--path needs a value/);
	});

	test("checks required parameters before calling", () => {
		assertUsage(parse(["write", "--path", "a.txt"]), /missing required --content/);
		assertUsage(parse(["write", "-"], '{"path":"a.txt"}'), /missing required --content/);
	});

	test("treats excluded tools as unknown", () => {
		for (const { name } of excluded) assertUsage(parse([name]), /unknown tool/);
		assertUsage(parse(["bash", "--command", "ls"]), /unknown tool "bash"/);
	});

	test("--json before the name asks for structured output; after it, it is an unknown flag", () => {
		const command = parse(["--json", "write", "--path", "a", "--content", "b"]);
		assert.equal(command.kind === "call" && command.json, true);
		assert.equal(callArgs(parse(["write", "--path", "a", "--content", "b"])).path, "a");
		assertUsage(parse(["write", "--path", "a", "--content", "b", "--json"]), /--json goes before the tool name/);
	});

	test("parses list, help, and usage forms", () => {
		assert.deepEqual(parse(["--list"]), { kind: "list" });
		assert.deepEqual(parse(["--help"]), { kind: "help" });
		assert.deepEqual(parse(["write", "--help"]), { kind: "help", tool: write });
		assertUsage(parse([]), /Usage:/);
		assertUsage(parse(["--json"]), /expected a tool name/);
		assertUsage(parse(["nosuch"]), /unknown tool "nosuch"/);
	});
});

describe("parseCommand text forms: tool <name> <path> with text on stdin", () => {
	const textTools = [probe, edit, write];
	const block = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n`;
	const editArgs = (stdin: string) => callArgs(parseCommand(["edit", "src/app.js"], stdin, textTools));
	const editUsage = (stdin: string, pattern: RegExp) => assertUsage(parseCommand(["edit", "src/app.js"], stdin, textTools), pattern);

	test("edit: one block becomes one edit, its lines joined without the newline before the next marker", () => {
		assert.deepEqual(editArgs(block("const a = 1;\nconst b = 2;", "const a = 3;")), {
			path: "src/app.js",
			edits: [{ oldText: "const a = 1;\nconst b = 2;", newText: "const a = 3;" }],
		});
	});

	test("edit: several blocks become edits in order, with blank lines around and between them", () => {
		const stdin = `\n${block("one", "uno")}\n\n${block("two\n\nthree", "dos")}\n`;
		assert.deepEqual(editArgs(stdin).edits, [
			{ oldText: "one", newText: "uno" },
			{ oldText: "two\n\nthree", newText: "dos" },
		]);
	});

	test("edit: markers match with trailing whitespace and CRLF line ends, and an indented marker is text", () => {
		const stdin = "<<<<<<< SEARCH  \r\nold\r\n  =======\r\n======= \t\r\nnew\r\n>>>>>>> REPLACE\r\n";
		assert.deepEqual(editArgs(stdin).edits, [{ oldText: "old\n  =======", newText: "new" }]);
	});

	test("edit: an empty REPLACE deletes the old text", () => {
		assert.deepEqual(editArgs("<<<<<<< SEARCH\nconsole.log(x);\n=======\n>>>>>>> REPLACE\n").edits, [{ oldText: "console.log(x);", newText: "" }]);
	});

	test("edit: malformed blocks are usage errors that say what is wrong", () => {
		editUsage("", /edit: no <<<<<<< SEARCH \.\.\. >>>>>>> REPLACE block on stdin/);
		editUsage("\n\n", /no <<<<<<< SEARCH/);
		editUsage(`here is the change:\n${block("a", "b")}`, /line 1 is outside a <<<<<<< SEARCH/);
		editUsage(`${block("a", "b")}done\n`, /line 6 is outside a <<<<<<< SEARCH/);
		editUsage("<<<<<<< SEARCH\na\n", /the block on line 1 has no =======/);
		editUsage("<<<<<<< SEARCH\na\n=======\nb\n", /the block on line 1 has no >>>>>>> REPLACE/);
		editUsage("<<<<<<< SEARCH\na\n>>>>>>> REPLACE\n", /line 3 is >>>>>>> REPLACE, but the block on line 1 has no ======= yet/);
		editUsage("<<<<<<< SEARCH\na\n=======\nb\n<<<<<<< SEARCH\n", /line 5 is <<<<<<< SEARCH, but the block on line 1 has no >>>>>>> REPLACE yet/);
		editUsage("<<<<<<< SEARCH\na\n=======\nb\n=======\nc\n>>>>>>> REPLACE\n", /line 5 is =======, but the block on line 1 has no >>>>>>> REPLACE yet/);
		editUsage("<<<<<<< SEARCH\n=======\nb\n>>>>>>> REPLACE\n", /the block on line 1 has an empty SEARCH/);
		editUsage(block("a", "b").replace(">>>>>>> REPLACE", "> REPLACE"), /has no >>>>>>> REPLACE/);
		editUsage("", /Run tool edit --help/);
	});

	test("write: stdin is the file content, verbatim", () => {
		const content = "line 1\r\n  \\d+ $HOME\n\n<<<<<<< SEARCH\n";
		assert.deepEqual(callArgs(parseCommand(["write", "notes/a.txt"], content, textTools)), { path: "notes/a.txt", content });
		assert.deepEqual(callArgs(parseCommand(["write", "empty.txt"], "", textTools)), { path: "empty.txt", content: "" });
	});

	test("--json before the name still asks for structured output", () => {
		const command = parseCommand(["--json", "write", "a.txt"], "x", textTools);
		assert.equal(command.kind === "call" && command.json, true);
	});

	test("a tool without a text form gets a usage error that names the forms it accepts", () => {
		assertUsage(parseCommand(["probe", "a.txt"], "x", textTools), /probe: unexpected argument "a\.txt"; pass --key value flags, or one JSON object on stdin with tool probe -/);
	});

	test("a path next to flags, or two paths, stays a stray argument", () => {
		assertUsage(parseCommand(["write", "a.txt", "--content", "c"], undefined, textTools), /unexpected argument "a\.txt"/);
		assertUsage(parseCommand(["edit", "a.txt", "b.txt"], undefined, textTools), /unexpected argument "a\.txt"/);
	});
});

describe("readsStdin", () => {
	test("is true for tool <name> - and tool <name> <path>, with or without --json", () => {
		for (const argv of [["write", "-"], ["--json", "write", "-"], ["edit", "a.txt"], ["--json", "edit", "src/a.js"], ["probe", "x"]]) {
			assert.equal(readsStdin(argv), true, argv.join(" "));
		}
	});

	test("is false for flags-only calls, flag values, help, and extra arguments", () => {
		const argvs = [
			["write", "--path", "a.txt", "--content", "-"],
			["write", "--path=a.txt"],
			["edit", "--help"],
			["edit", "-x"],
			["edit"],
			["edit", "a.txt", "b.txt"],
			["edit", "a.txt", "--json"],
			["--list"],
			["--list", "extra"],
			["--foo", "bar"],
			["--json", "--foo", "bar"],
		];
		for (const argv of argvs) assert.equal(readsStdin(argv), false, argv.join(" "));
	});
});

describe("runCommand", () => {
	const runInBash = (command: ParsedCommand, tools: readonly ToolSpec[], callTool: CallTool) => runCommand(command, tools, callTool, BASH_SYNTAX);
	const outcome = (result: CallOutcome["result"], isError = false): CallOutcome => ({ isError, result });

	test("prints text content to stdout, images as placeholders", async () => {
		const reply = await runInBash(parse(["write", "--path", "a", "--content", "b"]), tools, async () =>
			outcome({ content: [{ type: "text", text: "wrote a" }, { type: "image", mimeType: "image/png" }] }),
		);
		assert.deepEqual(reply, { exitCode: 0, stdout: "wrote a\n[image omitted: image/png]\n", stderr: "" });
	});

	test("--json prints structuredContent when present, text otherwise", async () => {
		const command = parse(["--json", "write", "--path", "a", "--content", "b"]);
		const structured = await runInBash(command, tools, async () =>
			outcome({ content: [{ type: "text", text: "wrote a" }], structuredContent: { bytes: 1 } }),
		);
		assert.equal(structured.stdout, '{"bytes":1}\n');
		const plain = await runInBash(command, tools, async () => outcome({ content: [{ type: "text", text: "wrote a" }] }));
		assert.equal(plain.stdout, "wrote a\n");
	});

	test("passes the parsed arguments to the tool and maps errors to exit 1 on stderr", async () => {
		const calls: unknown[] = [];
		const reply = await runInBash(parse(["write", "--path", "a", "--content", "b"]), tools, async (name, args) => {
			calls.push([name, args]);
			return outcome({ content: [{ type: "text", text: "blocked" }] }, true);
		});
		assert.deepEqual(calls, [["write", { path: "a", content: "b" }]]);
		assert.deepEqual(reply, { exitCode: 1, stdout: "", stderr: "blocked\n" });
	});

	test("usage errors exit 2 without calling the tool", async () => {
		let called = false;
		const reply = await runInBash(parse(["write", "--nope", "x"]), tools, async () => {
			called = true;
			return outcome({ content: [] });
		});
		assert.equal(reply.exitCode, 2);
		assert.match(reply.stderr, /unknown flag --nope/);
		assert.equal(called, false);
	});

	test("--list prints each tool's flags and first description line, without excluded tools", async () => {
		const reply = await runInBash(parse(["--list"]), tools, async () => outcome({ content: [] }));
		assert.equal(
			reply.stdout,
			[
				"probe --text <str> [--count <num>] [--limit <int>] [--force] [--options <json>] [--items <json>] [--either <json>]: Exercise every flag type.",
				"write --path <str> --content <str>: Write a file.",
				"",
			].join("\n"),
		);
	});

	test("<name> --help lists flags from the schema", async () => {
		const reply = await runInBash(parse(["probe", "--help"]), tools, async () => outcome({ content: [] }));
		assert.match(reply.stdout, /--text <string> \(required\)  Some text/);
		assert.match(reply.stdout, /--count <number>\n/);
		assert.match(reply.stdout, /--options <object as JSON>/);
		assert.match(reply.stdout, /--either <value as JSON>/);
		assert.match(reply.stdout, /tool probe - <<'EOF'/);
		assert.doesNotMatch(reply.stdout, /<path>/);
	});

	test("<name> --help shows a JSON flag's nested schema, the only place a hidden tool's nested arguments show", async () => {
		const query = {
			type: "object",
			description: "What to find",
			properties: { recordId: { type: "number" }, direction: { const: "asc" } },
			required: ["recordId", "direction"],
		};
		const lookup: ToolSpec = { name: "lookup", description: "Look a record up.", parameters: { type: "object", properties: { query } } };
		const reply = await runInBash(parseCommand(["lookup", "--help"], undefined, [lookup]), [lookup], async () => outcome({ content: [] }));
		const { description: _description, ...shape } = query;
		assert.match(reply.stdout, /\n {2}--query <object as JSON> {2}What to find\n {6}(.*)\n/);
		assert.deepEqual(JSON.parse(/\n {6}(.*)\n/.exec(reply.stdout)?.[1] ?? ""), shape);
		const plain = await runInBash(parse(["probe", "--help"]), tools, async () => outcome({ content: [] }));
		assert.match(plain.stdout, /--options <object as JSON>\n {2}--items/);
	});

	test("edit and write --help describe their text forms", async () => {
		const help = async (name: string) => (await runInBash(parseCommand([name, "--help"], undefined, [edit, write]), tools, async () => outcome({ content: [] }))).stdout;
		assert.match(await help("edit"), /\ntool edit <path> <<'EOF'\n<<<<<<< SEARCH\nold lines\n=======\nnew lines\n>>>>>>> REPLACE\nEOF\n/);
		assert.match(await help("write"), /tool write <path> <<'EOF'/);
	});

	test("a malformed edit block exits 2 without calling the tool", async () => {
		let called = false;
		const reply = await runInBash(parseCommand(["edit", "a.txt"], "<<<<<<< SEARCH\na\n", [edit]), [edit], async () => {
			called = true;
			return outcome({ content: [] });
		});
		assert.equal(reply.exitCode, 2);
		assert.match(reply.stderr, /has no =======/);
		assert.equal(called, false);
	});
});

describe("describeShell with bash syntax", () => {
	const guidance = /^- Make code changes with .*$/m;

	test("appends the Shellmode section listing the callable tools", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", tools, ["bash"], NO_GUIDELINES);
		assert.match(description, /^Run a command\.\n\nThis shell has a `tool` command/);
		assert.match(description, /\nTools:\n- probe --text <str> .*: Exercise every flag type\.\n- write --path <str> --content <str>: Write a file\.$/);
		assert.doesNotMatch(description, /- read\b/);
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

	test("points code changes at tool edit, with a block example, when edit is callable but not declared", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", [edit, write], ["bash"], NO_GUIDELINES);
		assert.match(description, guidance);
		const line = guidance.exec(description)?.[0] ?? "";
		assert.match(line, /`tool edit`/);
		assert.match(line, /create files with `tool write <path> <<'EOF'`/);
		assert.match(line, /Shell commands remain the right tool for mechanical rewrites across many files/);
		assert.match(line, /one or more blocks/);
		assert.doesNotMatch(description, /tool edit -|"oldText"/);
		const example = /^tool edit (\S+) <<'EOF'\n([^]*?)\nEOF$/m.exec(description);
		assert.ok(example, description);
		assert.deepEqual(callArgs(parseCommand(["edit", example[1]!], `${example[2]}\n`, [edit])), {
			path: "src/app.js",
			edits: [{ oldText: "const retries = 3;", newText: "const retries = 5;" }],
		});
	});

	test("names the declared edit and write tools themselves, without the tool edit example", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", [edit, write], ["bash", "edit", "write"], NO_GUIDELINES);
		const line = guidance.exec(description)?.[0] ?? "";
		assert.match(line, /the `edit` tool/);
		assert.match(line, /create files with the `write` tool\./);
		assert.doesNotMatch(description, /`tool edit`|tool edit |<<<<<<< SEARCH|tool write </);
	});

	test("leaves out file creation when write is not callable", () => {
		const line = guidance.exec(describeShell(BASH_SYNTAX, "Run a command.", [edit], ["bash"], NO_GUIDELINES))?.[0] ?? "";
		assert.match(line, /`tool edit`/);
		assert.doesNotMatch(line, /create files/);
	});

	test("has no edit guidance when edit is not callable", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", tools, ["bash", "edit"], NO_GUIDELINES);
		assert.doesNotMatch(description, /code changes|tool edit/);
	});

	test("shows an undeclared tool's guidelines under its line", () => {
		const guidelines = new Map([["probe", ["Call probe once per file.", "  ", "  Prefer --text over --options.  "]]]);
		const description = describeShell(BASH_SYNTAX, "Run a command.", tools, ["bash"], guidelines);
		const listing = description.split("\n").slice(-4);
		assert.match(listing[0]!, /^- probe --text <str> .*: Exercise every flag type\.$/);
		assert.deepEqual(listing.slice(1), ["  - Call probe once per file.", "  - Prefer --text over --options.", "- write --path <str> --content <str>: Write a file."]);
	});

	test("leaves out the guidelines of declared tools, which the system prompt has, and of the file tools, which the edit line covers", () => {
		const guidelines = new Map([
			["probe", ["Call probe once per file."]],
			["edit", ["Each edits[].oldText must match."]],
			["write", ["Use write only for new files."]],
		]);
		const description = describeShell(BASH_SYNTAX, "Run a command.", [probe, edit, write], ["bash", "probe"], guidelines);
		assert.doesNotMatch(description, /^ {2}- /m);
	});

	test("leaves the description alone when tool has nothing to call", () => {
		assert.equal(describeShell(BASH_SYNTAX, "Run a command.", excluded, ["bash"], NO_GUIDELINES), "Run a command.");
	});

	test("gives each namespace one line after the tools, with its count and description", () => {
		const groups = [{ name: "ci", description: "CI for this repository\nGitHub Actions", count: 5 }, { name: "wiki", count: 1 }];
		const lines = describeShell(BASH_SYNTAX, "Run a command.", [write], ["bash"], NO_GUIDELINES, groups).split("\n");
		assert.deepEqual(lines.slice(-5), [
			"Tools:",
			"- write --path <str> --content <str>: Write a file.",
			"More tools, by namespace. `tool --list | grep <word>` lists them with their flags:",
			"- ci (5 tools): CI for this repository",
			"- wiki (1 tool)",
		]);
	});

	test("writes the section when only namespaces have tools", () => {
		const description = describeShell(BASH_SYNTAX, "Run a command.", excluded, ["bash"], NO_GUIDELINES, [{ name: "ci", count: 2 }]);
		assert.match(description, /^Run a command\.\n\nThis shell has a `tool` command/);
		assert.doesNotMatch(description, /Tools:/);
		assert.match(description, /\nMore tools, by namespace\. .*:\n- ci \(2 tools\)$/);
	});
});

describe("rewriteServersSection", () => {
	const server = (name: string, exposure: "codemode" | "deferred", description?: string) => ({
		entry: { name, source: "test", config: { command: "server", exposure, ...(description && { description }) } },
	});

	test("points Pi's section for codemode and tool_search servers at tool --list, and keeps the descriptions", () => {
		const section = renderServersSection([server("docs", "codemode", "Product docs"), server("ci", "deferred", "CI runs")]) ?? "";
		assert.match(section, /`codemode`.*`tool_search`/);
		assert.equal(
			rewriteServersSection(section),
			[
				"MCP servers whose tools are not declared to you. Their tools run through the shell's `tool` command, and `tool --list` finds them.",
				"- mcp__ci: CI runs",
				"- mcp__docs: Product docs",
			].join("\n"),
		);
	});

	test("finds the servers past the section's limit with tool --list", () => {
		const servers = Array.from({ length: 200 }, (_, index) => server(`server_${index}`, "deferred"));
		const lines = rewriteServersSection(renderServersSection(servers) ?? "").split("\n");
		assert.match(lines[0]!, /`tool --list` finds them\.$/);
		assert.match(lines.at(-1)!, /^- … \d+ more servers; find their tools with `tool --list`$/);
		assert.ok(lines.slice(1, -1).every((line) => /^- mcp__server_\d+$/.test(line)), lines.join("\n"));
	});

	test("leaves text it does not know alone, such as a server description that quotes the section", () => {
		const text = "Servers you can reach.\n- mcp__ci (remote): CI runs";
		assert.equal(rewriteServersSection(text), text);
		const quoting = renderServersSection([server("docs", "deferred", "Docs; find their tools with searchTools()")]) ?? "";
		assert.match(rewriteServersSection(quoting), /\n- mcp__docs: Docs; find their tools with searchTools\(\)$/);
	});
});

describe("describeShell with PowerShell syntax", () => {
	test("writes the section in PowerShell: here-strings, $LASTEXITCODE, Select-String, and no bash syntax", () => {
		const description = describeShell(PWSH_SYNTAX, "Run a command.", [edit, write], ["powershell"], NO_GUIDELINES, [{ name: "ci", count: 2 }]);
		assert.match(description, /^- A here-string piped to `tool <name> -`, holding one JSON object of all arguments: /m);
		assert.match(description, /`\$LASTEXITCODE` holds the exit code: 0 ok, .* while this powershell call runs/);
		assert.match(description, /create files with a here-string piped to `tool write <path>`\./);
		assert.match(description, /^More tools, by namespace\. `tool --list \| Select-String <word>` lists them/m);
		assert.doesNotMatch(description, /<<'EOF'|^EOF$|this bash call|xargs|`&` and `wait`|grep/m);
	});

	test("the edit example is a here-string whose text tool edit reads as one block", () => {
		const description = describeShell(PWSH_SYNTAX, "Run a command.", [edit, write], ["powershell"], NO_GUIDELINES);
		const example = /^@'\n([^]*?)\n'@ \| tool edit (\S+)$/m.exec(description);
		assert.ok(example, description);
		// The shim ends each piped line with a newline.
		assert.deepEqual(callArgs(parseCommand(["edit", example[2]!], `${example[1]}\n`, [edit])), {
			path: "src/app.js",
			edits: [{ oldText: "const retries = 3;", newText: "const retries = 5;" }],
		});
	});

	test("names the parallel form of the PowerShell that runs", () => {
		const parallel = (syntax: ShellSyntax) => /^- Run independent calls in parallel with (.*)\.$/m.exec(describeShell(syntax, "", [write], [], NO_GUIDELINES))?.[1];
		assert.equal(parallel(PWSH_SYNTAX), "`ForEach-Object -Parallel`");
		assert.equal(
			parallel(WINDOWS_POWERSHELL_SYNTAX),
			"`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
		);
		assert.equal(parallel(BASH_SYNTAX), "`&` and `wait`, or `xargs -P`");
	});

	test("tool <name> --help shows stdin as a here-string", async () => {
		const help = async (name: string) =>
			(await runCommand(parseCommand([name, "--help"], undefined, [edit, write]), [edit, write], async () => ({ isError: false, result: { content: [] } }), PWSH_SYNTAX)).stdout;
		assert.match(await help("edit"), /\n@'\n<<<<<<< SEARCH\nold lines\n=======\nnew lines\n>>>>>>> REPLACE\n'@ \| tool edit <path>\n/);
		assert.match(await help("write"), /one JSON object on stdin: a here-string piped to `tool write -`\n.*a here-string piped to `tool write <path>`/);
		assert.doesNotMatch(await help("edit"), /<<'EOF'/);
	});
});

describe("rebaseFilePath", () => {
	/** Where Pi's edit and write tools put `path` when they resolve it against `cwd`, by Pi's own resolver. */
	const piPuts = (path: unknown, cwd: string) => resolveToCwd(path as string, cwd);
	const outside = resolve("elsewhere");
	const forms = [
		"cfg.txt",
		"./a/b.txt",
		"../up.txt",
		".",
		"..",
		"@cfg.txt",
		"@sub2/cfg.txt",
		"@@cfg.txt",
		"~backup.txt",
		"~$report.docx",
		"~/notes.txt",
		"~",
		String.raw`~\notes.txt`,
		"file:notes.txt",
		"../@cfg.txt",
		"../@@cfg.txt",
		"../~/notes.txt",
		// On Windows, file c's alternate data stream, which Pi would read as a path on drive C when relative.
		"../c:ads1",
		pathToFileURL(join(outside, "url.txt")).href,
		join(outside, "abs.txt"),
	];

	for (const piCwd of [resolve("project"), resolve("My\u00A0Project")]) {
		test(`after a cd, Pi in ${basename(piCwd)} finds each path form where the shell would`, () => {
			// Pi would read a relative `@app/...` as a file mention and `~/...` as a home path.
			for (const movedTo of [join(piCwd, "sub"), join(piCwd, "@app"), join(piCwd, "~"), outside]) {
				for (const path of forms) {
					const rebased = rebaseFilePath("write", { path, content: "x" }, movedTo, [piCwd]);
					assert.equal(piPuts(rebased.path, piCwd), piPuts(path, movedTo), `${path} from ${movedTo}`);
				}
			}
		});
	}

	test("a path that stays inside Pi's directory stays relative, as in Pi's own calls", () => {
		const piCwd = resolve("project");
		assert.deepEqual(rebaseFilePath("edit", { path: "cfg.txt", edits: [] }, join(piCwd, "sub"), [piCwd]), { path: join("sub", "cfg.txt"), edits: [] });
	});

	test("a path inside the real directory of a linked Pi directory stays relative too", () => {
		// Pi works in `link`, whose real path is `real`. A shell child reports the real path after `cd sub`.
		const [link, real] = [resolve("link"), resolve("real")];
		assert.deepEqual(rebaseFilePath("write", { path: "cfg.txt" }, join(real, "sub"), [link, real]), { path: join("sub", "cfg.txt") });
	});

	test("keeps the very same arguments while the shell has not moved, for other tools, and for a path that is not a string", () => {
		const piCwd = resolve("project");
		const movedTo = join(piCwd, "sub");
		const args = { path: "cfg.txt", content: "x" };
		assert.equal(rebaseFilePath("write", args, undefined, [piCwd]), args);
		// A GitHub tool's path names a file in a repo.
		const github = { owner: "o", repo: "r", path: "src/index.ts" };
		assert.equal(rebaseFilePath("get_file_contents", github, movedTo, [piCwd]), github);
		const invalid = { path: 7, content: "x" };
		assert.equal(rebaseFilePath("write", invalid, movedTo, [piCwd]), invalid);
	});
});
