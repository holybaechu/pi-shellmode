import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	type AttachImage,
	BASH_SYNTAX,
	type CallOutcome,
	type CallTool,
	type CommandScope,
	type CommandTool,
	describeShell,
	groupNames,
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
import { type Printed, showViews } from "../src/render.ts";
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
/** The command's scope in a session with no namespaces: Pi's excluded tools are left out. */
const toolScope = splitTools("shellmode", tools, () => undefined, new Map());
/** The tools of the `tools` group. */
const toolsOf = (scope: CommandScope): readonly CommandTool[] => scope.groups.find(({ name }) => name === "tools")?.tools ?? [];
const only = (...scoped: ToolSpec[]): CommandScope => ({ command: "shellmode", groups: [{ name: "tools", tools: scoped }] });
const noImages: AttachImage = () => "";
/** A tool that returns nothing, for commands whose call does not matter. */
const nothing: CallTool = async () => ({ isError: false, result: { content: [] } });

/** Parses `shellmode tools <argv>`. */
function parse(argv: string[]): ParsedCommand {
	return parseCommand(["tools", ...argv], toolScope);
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

	test("reads a lone - as a stray argument", () => {
		assertUsage(parse(["upload", "-"]), /^unexpected argument "-"; pass arguments as --key value$/);
		assertUsage(parse(["upload", "--path", "a.txt", "-"]), /^unexpected argument "-"/);
		assertUsage(parse(["--json", "upload", "-"]), /^unexpected argument "-"/);
	});

	test("takes - as a flag value when it follows a flag", () => {
		assert.deepEqual(callArgs(parse(["upload", "--path", "a.txt", "--content", "-"])), { path: "a.txt", content: "-" });
	});

	test("rejects unknown flags, repeated flags, and stray arguments", () => {
		assertUsage(parse(["upload", "--path", "a", "--content", "b", "--nope", "x"]), /unknown flag --nope/);
		assertUsage(parse(["upload", "--path", "a", "--path", "b", "--content", "c"]), /--path given more than once/);
		assertUsage(parse(["upload", "a.txt", "--content", "c"]), /unexpected argument "a\.txt"/);
		assertUsage(parse(["upload", "a.txt"]), /unexpected argument "a\.txt"; pass arguments as --key value/);
		assertUsage(parse(["upload", "--path"]), /--path needs a value/);
	});

	test("checks required parameters before calling", () => {
		assertUsage(parse(["upload", "--path", "a.txt"]), /missing required --content/);
	});

	test("treats excluded tools as unknown, Pi's file tools among them", () => {
		for (const { name } of excluded) assertUsage(parse([name]), new RegExp(`^unknown tool "${name}" of shellmode tools\nTools: probe, upload$`));
		assertUsage(parse(["edit", "--path", "a.txt", "--edits", "[]"]), /unknown tool "edit" of shellmode tools/);
		assertUsage(parse(["write", "a.txt"]), /unknown tool "write" of shellmode tools/);
	});

	test("--json before the group or the tool asks for structured output; after the tool, it is an unknown flag", () => {
		for (const argv of [["--json", "tools", "upload"], ["tools", "--json", "upload"], ["--json", "tools", "--json", "upload"]]) {
			const command = parseCommand([...argv, "--path", "a", "--content", "b"], toolScope);
			assert.equal(command.kind === "call" && command.json, true, argv.join(" "));
		}
		assert.equal(callArgs(parse(["upload", "--path", "a", "--content", "b"])).path, "a");
		assertUsage(parse(["upload", "--path", "a", "--content", "b", "--json"]), /^--json goes before the tool name: shellmode tools --json <tool> \.\.\.$/);
	});

	test("parses list, help, and usage forms", () => {
		const group = { command: "shellmode tools", tools: toolsOf(toolScope) };
		assert.deepEqual(parseCommand(["--list"], toolScope), { kind: "list", scope: toolScope });
		assert.deepEqual(parseCommand(["--help"], toolScope), { kind: "help", scope: toolScope });
		assert.deepEqual(parse(["--list"]), { kind: "list", scope: group });
		assert.deepEqual(parse(["--help"]), { kind: "help", scope: group });
		assert.deepEqual(parse(["upload", "--help"]), { kind: "help", scope: group, tool: { ...upload, guidelines: [] } });
		assertUsage(parseCommand([], toolScope), /^Usage:/);
		assertUsage(parse([]), /^Usage:\n {2}shellmode tools /);
		assertUsage(parseCommand(["--json"], toolScope), /^expected a group name, got nothing\n/);
		assertUsage(parseCommand(["--json", "--list"], toolScope), /^expected a group name, got --list\n/);
		assertUsage(parse(["--json"]), /^expected a tool name, got nothing\n/);
	});

	test("a tool's name without its group, and an unknown group, are usage errors that name the groups", () => {
		assert.deepEqual(parseCommand(["upload", "--path", "a"], toolScope), { kind: "usage", message: 'unknown group "upload"\nGroups: tools' });
		assert.deepEqual(parseCommand(["zappier", "--list"], toolScope), { kind: "usage", message: 'unknown group "zappier"\nGroups: tools' });
		assert.deepEqual(parseCommand(["Tools", "upload"], toolScope), { kind: "usage", message: 'unknown group "Tools"\nGroups: tools' });
		assert.deepEqual(parseCommand(["x"], splitTools("shellmode", excluded, () => undefined, new Map())), { kind: "usage", message: 'unknown group "x"' });
	});
});

describe("a required parameter whose schema accepts null", () => {
	const nullable = {
		typed: { type: ["string", "null"] },
		anyOf: { anyOf: [{ type: "string" }, { anyOf: [{ type: "null" }] }] },
		oneOf: { oneOf: [{ type: "integer" }, { const: null }] },
		flagged: { type: "string", nullable: true },
		choice: { enum: ["a", null] },
	};
	const find: ToolSpec = {
		name: "find",
		description: "Find a record.",
		parameters: {
			type: "object",
			properties: { ...nullable, title: { type: "string" }, either: { anyOf: [{ type: "string" }, { type: "number" }] }, page: { type: "integer" } },
			required: [...Object.keys(nullable), "title", "either"],
		},
	};
	const nulls = Object.fromEntries(Object.keys(nullable).map((key) => [key, null]));
	const scope = only(find);
	const parseFind = (argv: string[]) => parseCommand(["tools", "find", ...argv], scope);

	test("is null when left out, and keeps a value given", () => {
		assert.deepEqual(callArgs(parseFind(["--title", "t", "--either", "1"])), { title: "t", either: 1, ...nulls });
		assert.deepEqual(callArgs(parseFind(["--title", "t", "--either", "1", "--choice", '"a"'])), { title: "t", either: 1, ...nulls, choice: "a" });
	});

	test("is not required, while one that rejects null still is", () => {
		assert.deepEqual(parseFind([]), { kind: "usage", message: "find: missing required --title, --either" });
	});

	test("shows as optional in --list and --help", async () => {
		const list = await runCommand(parseCommand(["tools", "--list"], scope), nothing, noImages);
		assert.equal(
			list.stdout,
			"find --title <str> --either <json> [--typed <str>] [--anyOf <str>] [--oneOf <int>] [--flagged <str>] [--choice <json>] [--page <int>]: Find a record.\n",
		);
		const help = await runCommand(parseFind(["--help"]), nothing, noImages);
		assert.deepEqual(help.stdout.match(/^ {2}--\S+ <[^>]+>( \(required\))?/gm), [
			"  --typed <string>",
			"  --anyOf <string>",
			"  --oneOf <integer>",
			"  --flagged <string>",
			"  --choice <value as JSON>",
			"  --title <string> (required)",
			"  --either <value as JSON> (required)",
			"  --page <integer>",
		]);
	});
});

describe("a required parameter with a default", () => {
	// As AutomationBench's gmail_find_email declares them.
	const properties = {
		query: { type: "string" },
		max_results: { anyOf: [{ type: "integer" }, { type: "null" }], default: 10, description: "How many to return" },
		include_spam_trash: { anyOf: [{ type: "boolean" }, { type: "null" }], default: false },
		format: { anyOf: [{ type: "string", enum: ["full", "minimal"] }, { type: "null" }], default: "full" },
		labels: { type: "array", default: ["INBOX"] },
		page: { type: "integer", default: 1 },
	};
	const required = ["query", "max_results", "include_spam_trash", "format", "labels"];
	const scope = only({ name: "find_email", description: "Find email.", parameters: { type: "object", properties, required } });
	const parseFind = (argv: string[]) => parseCommand(["tools", "find_email", ...argv], scope);
	const defaults = { max_results: 10, include_spam_trash: false, format: "full", labels: ["INBOX"] };

	test("gets its default when left out, rather than null", () => {
		assert.deepEqual(callArgs(parseFind(["--query", "q"])), { query: "q", ...defaults });
		assert.deepEqual(callArgs(parseFind(["--query", "q", "--max_results", "5", "--format", "null"])), { query: "q", ...defaults, max_results: 5, format: null });
		assert.deepEqual(parseFind([]), { kind: "usage", message: "find_email: missing required --query" });
	});

	test("gets a copy of its default, which a tool cannot change for the next call", () => {
		const first = callArgs(parseFind(["--query", "q"]));
		(first.labels as string[]).push("SPAM");
		assert.deepEqual(callArgs(parseFind(["--query", "q"])).labels, ["INBOX"]);
		assert.deepEqual(properties.labels.default, ["INBOX"]);
	});

	test("is optional in --list, and --help shows each default", async () => {
		const list = await runCommand(parseCommand(["tools", "--list"], scope), nothing, noImages);
		assert.equal(list.stdout, "find_email --query <str> [--max_results <int>] [--include_spam_trash] [--format <full|minimal>] [--labels <json>] [--page <int>]: Find email.\n");
		const help = await runCommand(parseFind(["--help"]), nothing, noImages);
		assert.deepEqual(help.stdout.split("\n").filter((line) => line.startsWith("  --")), [
			"  --query <string> (required)",
			"  --max_results <integer> (default 10)  How many to return",
			"  --include_spam_trash <boolean> (default false)",
			'  --format <full|minimal> (default "full")',
			'  --labels <array as JSON> (default ["INBOX"])',
			"  --page <integer> (default 1)",
		]);
	});
});

describe("a flag whose schema is one simple type or null", () => {
	const $defs = { Title: { anyOf: [{ type: "string" }, { type: "null" }] } };
	const properties = {
		str: { anyOf: [{ type: "string" }, { type: "null" }] },
		int: { type: ["integer", "null"] },
		num: { oneOf: [{ type: "null" }, { type: "number" }] },
		bool: { type: "boolean", nullable: true },
		status: { anyOf: [{ type: "string", enum: ["open", "closed"] }, { type: "null" }] },
		ref: { $ref: "#/$defs/Title" },
		several: { anyOf: [{ type: "string" }, { type: "integer" }, { type: "null" }] },
		object: { anyOf: [{ type: "object" }, { type: "null" }] },
		list: { type: ["array", "null"] },
	};
	const scope = only({ name: "zap", description: "Find in Zapier.", parameters: { type: "object", $defs, properties } });
	const parseZap = (argv: string[]) => parseCommand(["tools", "zap", ...argv], scope);

	test("shows that type in --list and --help, and <json> for objects, arrays and several types", async () => {
		const list = await runCommand(parseCommand(["tools", "--list"], scope), nothing, noImages);
		assert.equal(
			list.stdout,
			"zap [--str <str>] [--int <int>] [--num <num>] [--bool] [--status <open|closed>] [--ref <str>] [--several <json>] [--object <json>] [--list <json>]: Find in Zapier.\n",
		);
		const help = await runCommand(parseZap(["--help"]), nothing, noImages);
		assert.deepEqual(help.stdout.match(/^ {2}--\S+ <[^>]+>/gm), [
			"  --str <string>",
			"  --int <integer>",
			"  --num <number>",
			"  --bool <boolean>",
			"  --status <open|closed>",
			"  --ref <string>",
			"  --several <value as JSON>",
			"  --object <value as JSON>",
			"  --list <value as JSON>",
		]);
	});

	test("reads a value as that type, with no JSON quotes", () => {
		const argv = ["--str", "cash", "--int", "3", "--num", "1.5", "--bool", "--status", "open", "--ref", "x", "--several", '"s"', "--object", '{"a":1}', "--list", "[1]"];
		assert.deepEqual(callArgs(parseZap(argv)), { str: "cash", int: 3, num: 1.5, bool: true, status: "open", ref: "x", several: "s", object: { a: 1 }, list: [1] });
		assert.deepEqual(callArgs(parseZap(["--bool", "false", "--str", '"cash"'])), { bool: false, str: '"cash"' });
		assertUsage(parseZap(["--int", "x"]), /--int expects an integer, got "x"/);
	});

	test("takes null for `null`", () => {
		const keys = Object.keys(properties);
		assert.deepEqual(callArgs(parseZap(keys.flatMap((key) => [`--${key}`, "null"]))), Object.fromEntries(keys.map((key) => [key, null])));
		assert.deepEqual(callArgs(parseZap(["--str=null", "--bool", "null"])), { str: null, bool: null });
	});

	test("a flag that rejects null reads `null` as its type", () => {
		assert.deepEqual(callArgs(parse(["probe", "--text", "null"])), { text: "null" });
		assertUsage(parse(["probe", "--text", "t", "--limit", "null"]), /--limit expects an integer, got "null"/);
		assertUsage(parse(["probe", "--text", "t", "--force", "null"]), /unexpected argument "null"/);
	});
});

describe("a flag whose every alternative pins its value with enum or const", () => {
	// TypeBox writes a union of literals as `const` branches, and a number literal as type number.
	const $defs = { State: { type: "string", enum: ["submitted", "in_progress", "waiting_on_customer", "resolved"] } };
	const properties = {
		status: { anyOf: [{ type: "string", const: "open" }, { type: "string", const: "closed" }] },
		priority: { anyOf: [{ type: "string", const: "low" }, { type: "null" }, { type: "string", const: "high" }] },
		state: { anyOf: [{ $ref: "#/$defs/State" }, { type: "null" }], description: "Its new state" },
		type: { anyOf: [{ type: "integer", enum: [1, 2, 3, 8] }, { type: "null" }] },
		size: { anyOf: [{ type: "number", const: 1 }, { type: "number", const: 2 }] },
		mode: { anyOf: [{ type: "string", const: "auto" }, { type: "string" }] },
	};
	const scope = only({ name: "ticket", description: "Update a ticket.", parameters: { type: "object", $defs, properties, required: ["status"] } });

	test("shows its choices in --list up to the limit, and all of them in --help, and none when an alternative is open", async () => {
		const list = await runCommand(parseCommand(["tools", "--list"], scope), nothing, noImages);
		assert.equal(list.stdout, "ticket --status <open|closed> [--priority <low|high>] [--state <str>] [--type <1|2|3|8>] [--size <1|2>] [--mode <str>]: Update a ticket.\n");
		const help = await runCommand(parseCommand(["tools", "ticket", "--help"], scope), nothing, noImages);
		assert.deepEqual(help.stdout.split("\n").filter((line) => line.startsWith("  --")), [
			"  --status <open|closed> (required)",
			"  --priority <low|high>",
			"  --state <submitted|in_progress|waiting_on_customer|resolved>  Its new state",
			"  --type <1|2|3|8>",
			"  --size <1|2>",
			"  --mode <string>",
		]);
	});

	test("shows choices that would not read plainly as JSON in --help, and choices of another type not at all", async () => {
		const odd = {
			sep: { type: "string", enum: [",", "|", "\t"] },
			empty: { type: "string", enum: ["", "asc"] },
			spaced: { type: "string", enum: ["in progress", "done"] },
			mixed: { type: "integer", enum: [1, "a", 2.5, 2] },
		};
		const oddScope = only({ name: "sort", description: "Sort rows.", parameters: { type: "object", properties: odd } });
		const list = await runCommand(parseCommand(["tools", "--list"], oddScope), nothing, noImages);
		assert.equal(list.stdout, "sort [--sep <str>] [--empty <str>] [--spaced <in progress|done>] [--mixed <1|2>]: Sort rows.\n");
		const help = await runCommand(parseCommand(["tools", "sort", "--help"], oddScope), nothing, noImages);
		assert.deepEqual(help.stdout.split("\n").filter((line) => line.startsWith("  --")), [
			'  --sep <string, one of [",","|","\\t"]>',
			'  --empty <string, one of ["","asc"]>',
			"  --spaced <in progress|done>",
			"  --mixed <1|2>",
		]);
	});
});

describe("whether a required parameter's schema accepts null", () => {
	const $defs = { Maybe: { type: ["string", "null"] }, Loop: { anyOf: [{ type: "null" }, { $ref: "#/$defs/Loop" }] }, Self: { $ref: "#/$defs/Self" } };
	const accepts = {
		ref: { $ref: "#/$defs/Maybe" },
		definitions: { $ref: "#/definitions/Maybe" },
		allOf: { allOf: [{ type: ["string", "null"] }, { $ref: "#/$defs/Maybe" }] },
		loop: { $ref: "#/$defs/Loop" },
		nullableEnum: { type: "string", nullable: true, enum: ["a", null] },
	};
	const rejects = {
		enumWithoutNull: { type: ["string", "null"], enum: ["a", "b"] },
		typeWithoutNull: { type: "string", enum: ["a", null] },
		constNotNull: { type: ["string", "null"], const: "a" },
		allOfNotNull: { allOf: [{ type: ["string", "null"] }, { type: "string" }] },
		selfRef: { $ref: "#/$defs/Self" },
		remoteRef: { $ref: "https://example.com/maybe.json" },
		anything: {},
	};
	const parameters = { type: "object", $defs, definitions: { Maybe: $defs.Maybe }, properties: { ...accepts, ...rejects }, required: [...Object.keys(accepts), ...Object.keys(rejects)] };
	const scope = only({ name: "find", description: "Find a record.", parameters });
	const parseFind = (argv: string[]) => parseCommand(["tools", "find", ...argv], scope);

	test("is null when left out only when every keyword allows null, one says so, and its $refs agree", () => {
		const message = `find: missing required ${Object.keys(rejects).map((key) => `--${key}`).join(", ")}`;
		assert.deepEqual(parseFind([]), { kind: "usage", message });
		const given = Object.fromEntries(Object.keys(rejects).map((key) => [key, "a"]));
		// The string flags take the bare word, and the flags of the other schemas JSON.
		const strings = ["enumWithoutNull", "typeWithoutNull", "constNotNull"];
		const argv = Object.keys(rejects).flatMap((key) => [`--${key}`, strings.includes(key) ? "a" : '"a"']);
		assert.deepEqual(callArgs(parseFind(argv)), { ...given, ...Object.fromEntries(Object.keys(accepts).map((key) => [key, null])) });
	});
});

describe("runCommand", () => {
	const run = (command: ParsedCommand, callTool: CallTool) => runCommand(command, callTool, noImages);
	const outcome = (result: CallOutcome["result"], isError = false): CallOutcome => ({ isError, result });

	test("prints text content to stdout, and in place of each image the line attaching it", async () => {
		const attached: unknown[] = [];
		const attach: AttachImage = (image) => {
			attached.push(image);
			return `[image ${attached.length} attached: ${image.mimeType}]`;
		};
		const image = { type: "image", data: "aGk=", mimeType: "image/png" } as const;
		const reply = await runCommand(parse(["upload", "--path", "a", "--content", "b"]), async () => outcome({ content: [{ type: "text", text: "wrote a" }, image] }), attach);
		assert.deepEqual(reply, { exitCode: 0, stdout: "wrote a\n[image 1 attached: image/png]\n", stderr: "" });
		assert.deepEqual(attached, [image]);
	});

	test("attaches only image parts with data, and prints any other part as JSON", async () => {
		const attached: unknown[] = [];
		const attach: AttachImage = (image) => {
			attached.push(image);
			return "[attached]";
		};
		const parts = [{ type: "image", data: 42, mimeType: "image/png" }, { type: "resource", resource: { uri: "file:///a.txt" } }, { type: "text", text: "t" }];
		const reply = await runCommand(parse(["upload", "--path", "a", "--content", "b"]), async () => outcome({ content: parts }), attach);
		assert.equal(reply.stdout, '{"type":"image","data":42,"mimeType":"image/png"}\n{"type":"resource","resource":{"uri":"file:///a.txt"}}\nt\n');
		assert.deepEqual(attached, []);
	});

	test("--json prints structuredContent when present, text otherwise", async () => {
		const command = parseCommand(["--json", "tools", "upload", "--path", "a", "--content", "b"], toolScope);
		const structured = await run(command, async () => outcome({ content: [{ type: "text", text: "wrote a" }], structuredContent: { bytes: 1 } }));
		assert.equal(structured.stdout, '{"bytes":1}\n');
		const plain = await run(command, async () => outcome({ content: [{ type: "text", text: "wrote a" }] }));
		assert.equal(plain.stdout, "wrote a\n");
	});

	test("--json prints an MCP tool's data: its own structuredContent, else the JSON its one text part holds, as the server wrote it", async () => {
		const mcpScope = splitTools("shellmode", [{ ...upload, name: "mcp__drive__upload" }], (name) => (name.startsWith("mcp__drive__") ? "mcp__drive" : undefined), new Map([["mcp__drive", "drive"]]));
		const command = parseCommand(["--json", "drive", "upload", "--path", "a", "--content", "b"], mcpScope);
		const text = '{"30": "gold", "4": "silver", "id": 12345678901234567890, "price": 1.0}';
		const callResult = (structured: object) => async () => outcome({ content: [{ type: "text", text }], structuredContent: structured });
		const data = await run(command, callResult({ content: [{ type: "text", text }], isError: false }));
		assert.equal(data.stdout, `${text}\n`);
		const own = await run(command, callResult({ content: [{ type: "text", text }], structuredContent: { total: 3 } }));
		assert.equal(own.stdout, '{"total":3}\n');
		const prose = { content: [{ type: "text", text: "not JSON" }], isError: false };
		assert.equal((await run(command, callResult(prose))).stdout, `${JSON.stringify(prose)}\n`);
		const parts = { content: [{ type: "text", text }, { type: "text", text: '{"more": true}' }], isError: false };
		assert.equal((await run(command, callResult(parts))).stdout, `${JSON.stringify(parts)}\n`);
		const image = { content: [{ type: "text", text }, { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }], isError: false };
		assert.equal((await run(command, callResult(image))).stdout, `${JSON.stringify(image)}\n`);
		const failed = await run(command, async () => outcome({ content: [{ type: "text", text }], structuredContent: { content: [{ type: "text", text: '{"error": "gone"}' }], isError: true } }, true));
		assert.deepEqual(failed, { exitCode: 1, stdout: "", stderr: '{"error": "gone"}\n' });
	});

	test("--json prints the structured output of a tool that is no MCP tool as it is, though it holds a content array", async () => {
		const command = parseCommand(["--json", "tools", "upload", "--path", "a", "--content", "b"], toolScope);
		const message = { id: "msg_1", role: "assistant", content: [{ type: "text", text: '{"answer": 42}' }], usage: { output_tokens: 7 } };
		const reply = await run(command, async () => outcome({ content: [{ type: "text", text: "42" }], structuredContent: message }));
		assert.equal(reply.stdout, `${JSON.stringify(message)}\n`);
	});

	test("reports what each call printed, to stdout or stderr, with the text of its flags", async () => {
		const reported: Printed[] = [];
		const command = parse(["upload", "--path", "a", "--content", "b"]);
		const json = '{"success": true, "rows": [{"id": "r1", "n": 1}, {"id": "r2", "n": 2}]}';
		const reply = await runCommand(command, async () => outcome({ content: [{ type: "text", text: json }] }), noImages, (printed) => reported.push(printed));
		assert.equal(reply.stdout, `${json}\n`);
		await runCommand(command, async () => outcome({ content: [{ type: "text", text: "wrote a" }] }, true), noImages, (printed) => reported.push(printed));
		const args = { path: "a", content: "b" };
		assert.deepEqual(reported, [
			{ raw: `${json}\n`, args },
			{ raw: "wrote a\n", args },
		]);
	});

	test("reports the text the shell passed for each flag, unparsed", async () => {
		const reported: Printed[] = [];
		const command = parse(["probe", "--text", "t", "--count=1.50", "--force", "false", "--options", '{"id": 12345678901234567890, "b": 1.0}']);
		await runCommand(command, async () => outcome({ content: [{ type: "text", text: "ok" }] }), noImages, (printed) => reported.push(printed));
		assert.deepEqual(reported, [{ raw: "ok\n", args: { text: "t", count: "1.50", force: "false", options: '{"id": 12345678901234567890, "b": 1.0}' } }]);
	});

	test("reports the flags the shell passed, so a view shows the default of a required flag left out, not a reference to it", async () => {
		const footer = "Sent from the shared support inbox. Reply to this message to reach the on-call agent.";
		const parameters = { type: "object", properties: { to: { type: "string" }, footer: { type: "string", default: footer } }, required: ["to", "footer"] };
		const command = parseCommand(["tools", "send", "--to", "a@b.c"], only({ name: "send", description: "Send a message.", parameters }));
		const reported: Printed[] = [];
		const send: CallTool = async (_name, args) => outcome({ content: [{ type: "text", text: JSON.stringify({ sent: true, message: args }, null, 2) }] });
		const reply = await runCommand(command, send, noImages, (printed) => reported.push(printed));
		assert.deepEqual(reported, [{ raw: reply.stdout, args: { to: "a@b.c" } }]);
		assert.equal(showViews(reply.stdout, reported), `sent: true\nmessage:\n  to: a@b.c\n  footer: ${footer}\n`);
	});

	test("passes the parsed arguments to the tool and maps errors to exit 1 on stderr", async () => {
		const calls: unknown[] = [];
		const reply = await run(parse(["upload", "--path", "a", "--content", "b"]), async (name, args) => {
			calls.push([name, args]);
			return outcome({ content: [{ type: "text", text: "blocked" }] }, true);
		});
		assert.deepEqual(calls, [["upload", { path: "a", content: "b" }]]);
		assert.deepEqual(reply, { exitCode: 1, stdout: "", stderr: "blocked\n" });
	});

	test("usage errors exit 2 without calling the tool", async () => {
		let called = false;
		const reply = await run(parse(["upload", "--nope", "x"]), async () => {
			called = true;
			return outcome({ content: [] });
		});
		assert.equal(reply.exitCode, 2);
		assert.match(reply.stderr, /unknown flag --nope/);
		assert.equal(called, false);
	});

	test("shellmode tools --list prints each tool's flags and first description line, without excluded tools", async () => {
		const reply = await run(parse(["--list"]), nothing);
		assert.equal(
			reply.stdout,
			[
				"probe --text <str> [--count <num>] [--limit <int>] [--force] [--options <json>] [--items <json>] [--either <json>]: Exercise every flag type.",
				"upload --path <str> --content <str>: Upload a file.",
				"",
			].join("\n"),
		);
	});

	test("shellmode --list prints one line per group that has tools", async () => {
		const reply = await run(parseCommand(["--list"], toolScope), nothing);
		assert.equal(reply.stdout, "tools: 2 tools. shellmode tools --list lists them\n");
	});

	test("<tool> --help lists flags from the schema", async () => {
		const reply = await run(parse(["probe", "--help"]), nothing);
		assert.match(reply.stdout, /--text <string> \(required\) {2}Some text/);
		assert.match(reply.stdout, /--count <number>\n/);
		assert.match(reply.stdout, /--options <object as JSON>/);
		assert.match(reply.stdout, /--either <value as JSON>/);
		assert.match(reply.stdout, /\nUsage: shellmode tools \[--json\] probe \[flags\]\n/);
	});

	test("<tool> --help shows a JSON flag's nested schema, the only place a hidden tool's nested arguments show", async () => {
		const query = {
			type: "object",
			description: "What to find",
			properties: { recordId: { type: "number" }, direction: { const: "asc" } },
			required: ["recordId", "direction"],
		};
		const lookup: ToolSpec = { name: "lookup", description: "Look a record up.", parameters: { type: "object", properties: { query } } };
		const reply = await run(parseCommand(["tools", "lookup", "--help"], only(lookup)), nothing);
		const { description: _description, ...shape } = query;
		assert.match(reply.stdout, /\n {2}--query <object as JSON> {2}What to find\n {6}(.*)\n/);
		assert.deepEqual(JSON.parse(/\n {6}(.*)\n/.exec(reply.stdout)?.[1] ?? ""), shape);
		const plain = await run(parse(["probe", "--help"]), nothing);
		assert.match(plain.stdout, /--options <object as JSON>\n {2}--items/);
	});

	test("<tool> --help keeps a JSON flag's type when it is a list of types", async () => {
		const id: ToolSpec = { name: "get", description: "Get a record.", parameters: { type: "object", properties: { id: { type: ["string", "integer"], description: "Its id" } } } };
		const reply = await run(parseCommand(["tools", "get", "--help"], only(id)), nothing);
		assert.match(reply.stdout, /\n {2}--id <value as JSON> {2}Its id\n {6}\{"type":\["string","integer"\]\}\n/);
	});

	test("the usage teaches shellmode <group> <tool>", async () => {
		const reply = await run(parseCommand(["--help"], toolScope), nothing);
		assert.equal(
			reply.stdout,
			[
				"Usage:",
				"  shellmode [--json] <group> <tool> [--key value | --key=value]...",
				"  shellmode <group> <tool> --help    the tool's flags",
				"  shellmode <group> --list           the group's tools, with their flags",
				"  shellmode --list                   the groups: tools, then one per server",
				"",
			].join("\n"),
		);
	});

	test("a flag it does not own, and --, are usage errors", async () => {
		for (const flag of ["--version", "--", "-x"]) {
			const reply = await run(parseCommand([flag, "install"], toolScope), nothing);
			assert.equal(reply.exitCode, 2, flag);
			assert.match(reply.stderr, new RegExp(`^expected a group name, got ${flag}\nUsage:\n`), flag);
		}
	});
});

describe("describeShell with bash syntax", () => {
	test("appends the Shellmode section, which lists the tools of the tools group", () => {
		const description = describeShell(BASH_SYNTAX, "shellmode", "Run a command.", toolsOf(toolScope), ["bash"]);
		assert.match(description, /^Run a command\.\n\nIn this shell, `shellmode` runs Pi tools/);
		assert.match(description, /\n- `shellmode <group> <tool> --key value`, with the flags each tool lists below\./);
		assert.match(description, /\nGroups:\n- tools \(2 tools\):\n {2}- probe --text <str> .*: Exercise every flag type\.\n {2}- upload --path <str> --content <str>: Upload a file\.$/);
		assert.doesNotMatch(description, /^ *- (read|edit|write)\b/m);
	});

	test("names the command it is given", () => {
		const description = describeShell(BASH_SYNTAX, "myagent", "Run a command.", [upload], ["bash"], [{ name: "ci", count: 2 }]);
		assert.doesNotMatch(description, /`shellmode\b|\bshellmode </);
		assert.match(
			description,
			/In this shell, `myagent` runs Pi tools[^]*`myagent <group> <tool> --key value`[^]*`myagent <group> --list`[^]*`myagent <group> <tool> --help`[^]*`myagent --json <group> <tool> \.\.\.`[^]*`myagent` works only/,
		);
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
		const lines = describeShell(BASH_SYNTAX, "shellmode", "Run a command.", [log], ["bash"]).split("\n");
		assert.equal(
			lines.at(-1),
			"  - get_log --run_id <int> --job <str> [--offset <int>] [--verbose] [--scale <num>] [--status <success|failure|cancelled>] [--order <str>] [--filter <json>] [--ids <json>] [--either <json>]: Read a job's log.",
		);
	});

	test("shows an undeclared tool's guidelines under its line", () => {
		const guidelines = ["Call probe once per file.", "  ", "  Prefer --text over --options.  "];
		const listed = toolsOf(toolScope).map((tool) => (tool.name === "probe" ? { ...tool, guidelines } : tool));
		const description = describeShell(BASH_SYNTAX, "shellmode", "Run a command.", listed, ["bash"]);
		const listing = description.split("\n").slice(-4);
		assert.match(listing[0]!, /^ {2}- probe --text <str> .*: Exercise every flag type\.$/);
		assert.deepEqual(listing.slice(1), ["    - Call probe once per file.", "    - Prefer --text over --options.", "  - upload --path <str> --content <str>: Upload a file."]);
	});

	test("leaves out the guidelines of declared tools, which the system prompt has", () => {
		const description = describeShell(BASH_SYNTAX, "shellmode", "Run a command.", [{ ...probe, guidelines: ["Call probe once per file."] }, upload], ["bash", "probe"]);
		assert.doesNotMatch(description, /^ {4}- /m);
	});

	test("leaves the description alone when the command has nothing to call", () => {
		assert.equal(describeShell(BASH_SYNTAX, "shellmode", "Run a command.", toolsOf(splitTools("shellmode", excluded, () => undefined, new Map())), ["bash"]), "Run a command.");
	});

	test("gives each namespace's group one line after the tools group, with its count and description", () => {
		const groups = [{ name: "ci", description: "CI for this repository\nGitHub Actions", count: 5 }, { name: "wiki", count: 1 }];
		const description = describeShell(BASH_SYNTAX, "shellmode", "Run a command.", [upload], ["bash"], groups);
		assert.match(description, /\n- `shellmode <group> <tool> --key value`, with the flags each tool lists, below or in `shellmode <group> --list`\./);
		assert.deepEqual(description.split("\n").slice(-5), [
			"Groups:",
			"- tools (1 tool):",
			"  - upload --path <str> --content <str>: Upload a file.",
			"- ci (5 tools): CI for this repository",
			"- wiki (1 tool)",
		]);
	});

	test("teaches the same grammar when only namespaces have tools", () => {
		const description = describeShell(BASH_SYNTAX, "shellmode", "Run a command.", [], ["bash"], [{ name: "ci", count: 2 }]);
		assert.equal(
			description,
			[
				"Run a command.",
				"",
				"In this shell, `shellmode` runs Pi tools, so tool calls mix with pipes, loops, and other CLIs.",
				"- `shellmode <group> <tool> --key value`, with the flags `shellmode <group> --list` lists. `<json>` flags take JSON.",
				"- `shellmode <group> <tool> --help` describes a tool. `shellmode --json <group> <tool> ...` prints its structured output as JSON.",
				"- A call's JSON result is shown compactly wherever the output prints it whole. Pipes, files and variables hold the exact JSON.",
				"- Errors go to stderr with a nonzero exit code. `shellmode` works only while this bash call runs.",
				"- Run independent calls in parallel with `&` and `wait`.",
				"Groups:",
				"- ci (2 tools)",
			].join("\n"),
		);
	});
});

describe("groupNames", () => {
	const mcp = (...names: string[]) => names.map((name) => ({ namespace: `mcp__${name}` }));

	test("gives an MCP server its name as its tools spell it, whichever alias names it", () => {
		assert.deepEqual(Object.fromEntries(groupNames([{ namespace: "mcp__ci_runs", alias: "ci-runs" }, ...mcp("zapier")])), { mcp__ci_runs: "ci_runs", mcp__zapier: "zapier" });
	});

	test("gives another namespace its alias, else its own name", () => {
		assert.deepEqual(Object.fromEntries(groupNames([{ namespace: "tickets_ns", alias: "tickets" }, { namespace: "_internal" }])), { tickets_ns: "tickets", _internal: "_internal" });
	});

	test("falls back to Pi's name for tools or a flag, and leaves any other word, a name a tool has among them, alone", () => {
		assert.deepEqual(Object.fromEntries(groupNames(mcp("tools", "--list", "-x", "config", "install", "list", "zapier", "probe"))), {
			mcp__tools: "mcp__tools",
			"mcp__--list": "mcp__--list",
			"mcp__-x": "mcp__-x",
			mcp__config: "config",
			mcp__install: "install",
			mcp__list: "list",
			mcp__zapier: "zapier",
			mcp__probe: "probe",
		});
	});

	test("gives none of the namespaces that want one name that name, whatever their order", () => {
		const docs = [{ namespace: "mcp__docs" }, { namespace: "docs" }, { namespace: "manuals", alias: "docs" }];
		for (const order of [docs, [...docs].reverse()]) {
			assert.deepEqual(Object.fromEntries(groupNames(order)), { mcp__docs: "mcp__docs", docs: "docs", manuals: "manuals" });
		}
		// The name one namespace wants as Pi's is the name another wants as its own.
		assert.deepEqual(Object.fromEntries(groupNames([{ namespace: "mcp__mcp__docs" }, { namespace: "mcp__docs" }])), { mcp__mcp__docs: "mcp__mcp__docs", mcp__docs: "docs" });
	});

	test("gives no group to a namespace whose own name and Pi's are both taken, or are no word", () => {
		assert.deepEqual(Object.fromEntries(groupNames([{ namespace: "my tools" }, { namespace: "tools" }, { namespace: "-x", alias: "--list" }])), {});
	});
});

describe("splitTools", () => {
	const ns = (name: string): ToolSpec => ({ name, description: `${name} tool`, parameters: { type: "object", properties: {} } });
	const namespaceOf = (name: string) => /^(mcp__[^_]+(?:_[^_]+)*?)__/.exec(name)?.[1];
	const leavesOf = (scope: CommandScope) => scope.groups.filter(({ namespace }) => namespace).map(({ name, tools }) => [name, tools.map((tool) => [tool.name, tool.piName])]);
	const namesOf = (scope: CommandScope) => toolsOf(scope).map(({ name }) => name);

	test("moves a namespace's tools to its group under their leaf names, and the rest to the tools group, first", () => {
		const scope = splitTools("shellmode", [upload, ns("mcp__zapier__find_files"), ns("mcp__zapier__send")], namespaceOf, new Map([["mcp__zapier", "zapier"]]));
		assert.deepEqual(scope.groups[0], { name: "tools", tools: [{ ...upload, guidelines: [] }] });
		assert.deepEqual(leavesOf(scope), [["zapier", [["find_files", "mcp__zapier__find_files"], ["send", "mcp__zapier__send"]]]]);
	});

	test("leaves out Pi's excluded tools by their full names, so a server's write tool stays", () => {
		const scope = splitTools("shellmode", [...excluded, ns("mcp__fs__write")], namespaceOf, new Map([["mcp__fs", "fs"]]));
		assert.deepEqual(namesOf(scope), []);
		assert.deepEqual(leavesOf(scope), [["fs", [["write", "mcp__fs__write"]]]]);
	});

	test("keeps a tool's full name when its leaf is empty or starts with -, which no command could run", () => {
		const scope = splitTools("shellmode", [ns("mcp__ci__"), ns("mcp__ci__-x"), ns("mcp__ci__run")], namespaceOf, new Map([["mcp__ci", "ci"]]));
		assert.deepEqual(leavesOf(scope), [["ci", [["mcp__ci__", "mcp__ci__"], ["mcp__ci__-x", "mcp__ci__-x"], ["run", "mcp__ci__run"]]]]);
	});

	test("ends when two tools have the same name", () => {
		const scope = splitTools("shellmode", [ns("mcp__ci__run"), ns("mcp__ci__run")], namespaceOf, new Map([["mcp__ci", "ci"]]));
		assert.deepEqual(leavesOf(scope), [["ci", [["mcp__ci__run", "mcp__ci__run"], ["mcp__ci__run", "mcp__ci__run"]]]]);
	});

	test("gives a namespace without a name no group, and a group without tools an empty one", () => {
		const scope = splitTools("shellmode", [ns("mcp__wiki__read")], namespaceOf, new Map([["mcp__ci", "ci"]]));
		assert.deepEqual(scope.groups, [
			{ name: "tools", tools: [] },
			{ name: "ci", namespace: "mcp__ci", tools: [] },
		]);
	});
});

describe("a namespace's group", () => {
	const scope = splitTools("shellmode", [{ ...upload, name: "mcp__zapier__upload" }, probe], (name) => (name.startsWith("mcp__zapier__") ? "mcp__zapier" : undefined), new Map([["mcp__zapier", "zapier"]]), () => [
		"Use absolute paths.",
		" ",
	]);
	const calls: unknown[] = [];
	const run = (argv: string[]) =>
		runCommand(
			parseCommand(argv, scope),
			async (name, args) => {
				calls.push([name, args]);
				return { isError: false, result: { content: [{ type: "text", text: "done" }], structuredContent: { ok: true } } };
			},
			noImages,
		);

	test("runs its tools by their leaf names, with flags, with --json on either side of it", async () => {
		calls.length = 0;
		assert.equal((await run(["zapier", "upload", "--path", "a", "--content", "b"])).stdout, "done\n");
		assert.equal((await run(["--json", "zapier", "upload", "--path", "a", "--content", "b"])).stdout, '{"ok":true}\n');
		assert.equal((await run(["zapier", "--json", "upload", "--path", "a", "--content", "b"])).stdout, '{"ok":true}\n');
		assert.equal((await run(["tools", "probe", "--text", "t"])).stdout, "done\n");
		assert.deepEqual(calls, [...Array.from({ length: 3 }, () => ["mcp__zapier__upload", { path: "a", content: "b" }]), ["probe", { text: "t" }]]);
	});

	test("names itself in its usage, help and errors", async () => {
		assert.equal(
			(await run(["zapier"])).stderr,
			[
				"Usage:",
				"  shellmode zapier [--json] <tool> [--key value | --key=value]...",
				"  shellmode zapier <tool> --help    the tool's flags",
				"  shellmode zapier --list           the group's tools, with their flags",
				"",
			].join("\n"),
		);
		assert.equal((await run(["zapier", "--help"])).stdout, (await run(["zapier"])).stderr);
		const help = (await run(["zapier", "upload", "--help"])).stdout;
		assert.match(help, /^Upload a file\.\n- Use absolute paths\.\n\nUsage: shellmode zapier \[--json\] upload \[flags\]\n/);
		assert.match(help, /\nFlags:\n {2}--path <string> \(required\)\n {2}--content <string> \(required\)\n$/);
		assert.equal((await run(["zapier", "nosuch"])).stderr, 'unknown tool "nosuch" of shellmode zapier\nTools: upload\n');
		assert.equal((await run(["zapier", "upload", "--nope", "x"])).stderr, "upload: unknown flag --nope. Run shellmode zapier upload --help\n");
		assert.equal((await run(["zapier", "upload", "--path", "a", "--content", "b", "--json"])).stderr, "--json goes before the tool name: shellmode zapier --json <tool> ...\n");
	});

	test("lists its tools by their leaf names, each with its guidelines", async () => {
		assert.equal((await run(["zapier", "--list"])).stdout, "upload --path <str> --content <str>: Upload a file.\n  - Use absolute paths.\n");
		assert.equal((await run(["tools", "--list"])).stdout, "probe --text <str> [--count <num>] [--limit <int>] [--force] [--options <json>] [--items <json>] [--either <json>]: Exercise every flag type.\n  - Use absolute paths.\n");
	});

	test("gets one line in shellmode --list, after the tools group", async () => {
		assert.equal((await run(["--list"])).stdout, "tools: 1 tool. shellmode tools --list lists it\nzapier: 1 tool. shellmode zapier --list lists it\n");
	});

	test("is named, with the tools group, by an unknown group's error, a bare tool's name among them", async () => {
		assert.equal((await run(["zappier", "--list"])).stderr, 'unknown group "zappier"\nGroups: tools, zapier\n');
		assert.equal((await run(["Install"])).stderr, 'unknown group "Install"\nGroups: tools, zapier\n');
		assert.equal((await run(["probe", "--text", "t"])).stderr, 'unknown group "probe"\nGroups: tools, zapier\n');
		assert.equal((await run(["--json", "upload", "-"])).stderr, 'unknown group "upload"\nGroups: tools, zapier\n');
	});
});

describe("rewriteServersSection", () => {
	const server = (name: string, exposure: "codemode" | "deferred", description?: string) => ({
		entry: { name, source: "test", config: { command: "server", exposure, ...(description && { description }) } },
	});

	const nameOf = (namespace: string) => namespace.replace(/^mcp__/, "");

	test("names each codemode and tool_search server by its group, says how to run one with the command, and keeps the descriptions", () => {
		const section = renderServersSection([server("docs", "codemode", "Product docs"), server("git", "deferred", "Git history")]) ?? "";
		assert.match(section, /`codemode`.*`tool_search`/);
		assert.equal(
			rewriteServersSection(section, "shellmode", (namespace) => (namespace === "mcp__git" ? "mcp__git" : nameOf(namespace))),
			[
				"MCP servers whose tools are not declared to you. Each server below is a group of the `shellmode` shell command: `shellmode <server> --list` lists its tools with their flags, `shellmode <server> <tool> --key value` runs one, and `shellmode <server> <tool> --help` describes it.",
				"- docs: Product docs",
				"- mcp__git: Git history",
			].join("\n"),
		);
		assert.match(rewriteServersSection(section, "myagent", nameOf), /^MCP servers whose tools are not declared to you\. Each server below is a group of the `myagent` shell command: `myagent <server> --list`/);
	});

	test("finds the servers past the section's limit with shellmode --list", () => {
		const servers = Array.from({ length: 200 }, (_, index) => server(`server_${index}`, "deferred"));
		const lines = rewriteServersSection(renderServersSection(servers) ?? "", "shellmode", nameOf).split("\n");
		assert.match(lines[0]!, /`shellmode <server> <tool> --help` describes it\.$/);
		assert.match(lines.at(-1)!, /^- … \d+ more servers; find their tools with `shellmode --list`$/);
		assert.ok(lines.slice(1, -1).every((line) => /^- server_\d+$/.test(line)), lines.join("\n"));
	});

	test("leaves a server without a group, and what Pi says of codemode and tool_search, as Pi wrote them", () => {
		const section = renderServersSection([server("docs", "codemode", "Product docs"), server("git", "deferred", "Git history")]) ?? "";
		assert.equal(rewriteServersSection(section, "shellmode", (namespace) => (namespace === "mcp__docs" ? "docs" : undefined)), section.replace(/^- mcp__docs \(codemode\)/m, "- docs"));
		const many = renderServersSection(Array.from({ length: 200 }, (_, index) => server(`server_${index}`, "deferred"))) ?? "";
		const rewritten = rewriteServersSection(many, "shellmode", (namespace) => (namespace === "mcp__server_0" ? undefined : nameOf(namespace)));
		assert.equal(rewritten.split("\n")[0], many.split("\n")[0]);
		assert.match(rewritten, /\n- … \d+ more servers; find their tools with searchTools\(\)$/);
	});

	test("leaves text it does not know alone, such as a server description that quotes the section", () => {
		const text = "Servers you can reach.\n- mcp__ci (remote): CI runs";
		assert.equal(rewriteServersSection(text, "shellmode", nameOf), text);
		const quoting = renderServersSection([server("docs", "deferred", "Docs; find their tools with searchTools()")]) ?? "";
		assert.match(rewriteServersSection(quoting, "shellmode", nameOf), /\n- docs: Docs; find their tools with searchTools\(\)$/);
	});

	test("sectionServers finds each listed server's namespace", () => {
		const section = renderServersSection([server("docs", "codemode"), server("ci-runs", "deferred")]) ?? "";
		assert.deepEqual(sectionServers(section), [{ namespace: "mcp__ci_runs" }, { namespace: "mcp__docs" }]);
	});
});

describe("describeShell with PowerShell syntax", () => {
	test("writes the section in PowerShell's words, with no bash syntax", () => {
		const description = describeShell(PWSH_SYNTAX, "shellmode", "Run a command.", [upload], ["powershell"], [{ name: "ci", count: 2 }]);
		assert.match(description, /tool calls mix with pipelines, loops, and other commands\.\n/);
		assert.match(description, /\n- Errors go to stderr with a nonzero exit code\. `shellmode` works only while this powershell call runs\.\n/);
		assert.match(description, /^Groups:\n- tools \(1 tool\):$/m);
		assert.doesNotMatch(description, /this bash call|`&` and `wait`|other CLIs/);
	});

	test("names the parallel form of the PowerShell that runs", () => {
		const parallel = (syntax: ShellSyntax) => /^- Run independent calls in parallel with (.*)\.$/m.exec(describeShell(syntax, "shellmode", "", [upload], []))?.[1];
		assert.equal(parallel(PWSH_SYNTAX), "`ForEach-Object -Parallel`");
		assert.equal(
			parallel(WINDOWS_POWERSHELL_SYNTAX),
			"`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
		);
		assert.equal(parallel(BASH_SYNTAX), "`&` and `wait`");
	});
});
