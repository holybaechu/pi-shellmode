import { isAbsolute, relative, resolve, sep } from "node:path";
import { EXIT, readsStdin } from "./protocol.mjs";
import type { BridgeReply } from "./protocol.mjs";

/** What `tool` needs to know about a callable Pi tool. `ctx.tools` entries satisfy it. */
export interface ToolSpec {
	readonly name: string;
	readonly description: string;
	readonly parameters: object;
}

export type ParsedCommand =
	| { kind: "list" }
	| { kind: "help"; tool?: ToolSpec }
	| { kind: "call"; tool: ToolSpec; args: Record<string, unknown>; json: boolean }
	| { kind: "usage"; message: string };

/** The part of a nested call's outcome that `tool` prints. `ctx.executeTool()` results satisfy it. */
export interface CallOutcome {
	readonly isError: boolean;
	readonly result: {
		readonly content: ReadonlyArray<{ type: "text"; text: string } | { type: "image"; mimeType: string }>;
		readonly structuredContent?: unknown;
	};
}

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<CallOutcome>;

/** The shell already has these (cat, ls, grep, find), and the rest would recurse or nest an orchestrator. */
const EXCLUDED = new Set(["read", "ls", "grep", "find", "bash", "powershell", "codemode"]);

export function shellmodeTools(tools: readonly ToolSpec[]): ToolSpec[] {
	return tools.filter((tool) => !EXCLUDED.has(tool.name));
}

/**
 * Pi's file tools. Their `path` names a local file, and the section's edit line covers their use, so the section leaves
 * out their own guidelines. Another tool's `path` need not name a local file, such as a path inside a GitHub repo.
 */
const FILE_TOOLS = new Set(["edit", "write"]);

/** What Pi resolves without its working directory once it strips a leading `@`: home paths and `file://` URLs. */
const CWD_FREE = process.platform === "win32" ? /^~(?:$|[\\/])|^file:\/\// : /^~(?:$|\/)|^file:\/\//;

/**
 * A relative path Pi would not take as one: a file mention's `@`, a home path, a `file://` URL, and on Windows a drive
 * prefix, as in `c:x`, the alternate data stream of a file named `c`.
 */
const REREAD = process.platform === "win32" ? /^@|^~(?:$|[\\/])|^file:\/\/|^[A-Za-z]:/ : /^@|^~(?:$|\/)|^file:\/\//;

/**
 * A file tool's arguments with a relative `path` that Pi finds where the shell would from `movedTo`, the directory a
 * `cd` moved it to. `piCwds` spells Pi's working directory as Pi has it, then as its real path. The new path is relative
 * when it stays inside either spelling, as Pi's own calls are, and absolute otherwise. Every other call, and every call
 * while the shell has not moved, keeps `args` itself.
 */
export function rebaseFilePath(
	toolName: string,
	args: Record<string, unknown>,
	movedTo: string | undefined,
	piCwds: readonly string[],
): Record<string, unknown> {
	const { path } = args;
	if (movedTo === undefined || !FILE_TOOLS.has(toolName) || typeof path !== "string") return args;
	// Like Pi, which takes `@` for a file mention's prefix.
	const bare = path.startsWith("@") ? path.slice(1) : path;
	if (isAbsolute(bare) || CWD_FREE.test(bare)) return args;
	const target = resolve(movedTo, bare);
	const inside = piCwds.map((dir) => relative(dir, target)).find((rel) => rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
	if (inside === undefined) return { ...args, path: target };
	return { ...args, path: inside === "" ? "." : REREAD.test(inside) ? `.${sep}${inside}` : inside };
}

/** Deferred tools of one namespace, which the section shows as one line. */
export interface ToolGroup {
	readonly name: string;
	readonly description?: string;
	readonly count: number;
}

/** The shell tools Shellmode overrides. */
export type Shell = "bash" | "powershell";

/** How the Shellmode section and `tool <name> --help` write one shell's code. */
export interface ShellSyntax {
	readonly shell: Shell;
	/** What tool calls mix with. */
	readonly mixes: string;
	/** The section's `tool <name> -` form, before its colon. */
	readonly jsonForm: string;
	/** Says where the exit code is, before the codes. */
	readonly exitCode: string;
	/** What can outlive the shell call. */
	readonly jobs: string;
	/** How to run independent calls in parallel. */
	readonly parallel: string;
	/** The command that keeps the lines of its input that match a word. */
	readonly search: string;
	/** `command` with text on its stdin, in a line of prose: an inline code span, or prose around one. */
	stdin(command: string): string;
	/** `command` with `lines` on its stdin, ready to copy. */
	block(command: string, lines: readonly string[]): string[];
}

export const BASH_SYNTAX: ShellSyntax = {
	shell: "bash",
	mixes: "pipes, loops, and other CLIs",
	jsonForm: "`tool <name> - <<'EOF'` followed by one JSON object of all arguments and `EOF`",
	exitCode: "Exit codes:",
	jobs: "background jobs",
	parallel: "`&` and `wait`, or `xargs -P`",
	search: "grep",
	stdin: (command) => `\`${command} <<'EOF'\``,
	block: (command, lines) => [`${command} <<'EOF'`, ...lines, "EOF"],
};

/** PowerShell 7, `pwsh.exe`, which Pi prefers. */
export const PWSH_SYNTAX: ShellSyntax = {
	shell: "powershell",
	mixes: "pipelines, loops, and other commands",
	jsonForm: "A here-string piped to `tool <name> -`, holding one JSON object of all arguments",
	exitCode: "`$LASTEXITCODE` holds the exit code:",
	jobs: "jobs",
	parallel: "`ForEach-Object -Parallel`",
	search: "Select-String",
	stdin: (command) => `a here-string piped to \`${command}\``,
	block: (command, lines) => ["@'", ...lines, `'@ | ${command}`],
};

/** Windows PowerShell 5.1, which Pi starts when it finds no PowerShell 7. It has no `ForEach-Object -Parallel`. */
export const WINDOWS_POWERSHELL_SYNTAX: ShellSyntax = {
	...PWSH_SYNTAX,
	parallel: "`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
};

/** A tool's text form, `tool <name> <path> <<'EOF'`: the path and stdin's text become the tool's arguments. */
interface TextForm {
	/** The end of `tool <name> --help`. */
	readonly help: (syntax: ShellSyntax) => string;
	readonly parse: (path: string, text: string) => ArgsResult;
}

const SEARCH = "<<<<<<< SEARCH";
const DIVIDER = "=======";
const REPLACE = ">>>>>>> REPLACE";

const TEXT_FORMS = new Map<string, TextForm>([
	[
		"edit",
		{
			help: (syntax) =>
				[
					"Or pass the path, and on stdin one or more blocks, each replacing the exact old lines with the new ones:",
					...syntax.block("tool edit <path>", [SEARCH, "old lines", DIVIDER, "new lines", REPLACE]),
					"Blank lines may separate blocks. An empty REPLACE deletes the old text but not its line break.",
				].join("\n"),
			parse: (path, text) => {
				const blocks = parseBlocks(text);
				return "error" in blocks ? blocks : { args: { path, edits: blocks.edits } };
			},
		},
	],
	[
		"write",
		{
			help: (syntax) => `Or pass the path, and the file's content on stdin: ${syntax.stdin("tool write <path>")}`,
			parse: (path, content) => ({ args: { path, content } }),
		},
	],
]);

const USAGE = `Usage:
  tool [--json] <name> [--key value | --key=value]...
  tool [--json] <name> -        all arguments as one JSON object on stdin
  tool [--json] <name> <path>   text on stdin, for ${[...TEXT_FORMS.keys()].join(" and ")}: see tool <name> --help
  tool <name> --help            the tool's flags
  tool --list                   callable tools, with their flags`;

/**
 * The shell's description followed by its Shellmode section, or `base` alone when `tool` has nothing to call.
 * `declared` names the tools whose declarations the model also sees, so the section can point at them directly.
 * `guidelines` holds the tools' `promptGuidelines`, by name. The system prompt leaves them out for undeclared tools, so the
 * section shows those under the tool's line, except for the file tools, whose use the edit line covers. Each of `groups`
 * gets one line after the tools, and `tool --list` lists its tools.
 */
export function describeShell(
	syntax: ShellSyntax,
	base: string,
	tools: readonly ToolSpec[],
	declared: readonly string[],
	guidelines: ReadonlyMap<string, readonly string[]>,
	groups: readonly ToolGroup[] = [],
): string {
	const listed = shellmodeTools(tools);
	if (listed.length === 0 && groups.length === 0) return base;
	const lines = [
		`This shell has a \`tool\` command that runs Pi tools, so tool calls mix with ${syntax.mixes}.`,
		"- `tool <name> --key value` or `--key=value`, with the flags each tool lists below. `<json>` takes JSON, and a bare boolean flag means true.",
		`- ${syntax.jsonForm}: use it for nested values. It cannot be mixed with flags.`,
		"- `tool --json <name> ...` prints the tool's structured output as JSON when it has one. `tool <name> --help` describes a tool and its flags.",
		`- Output goes to stdout and errors to stderr. ${syntax.exitCode} 0 ok, 1 the tool failed or was blocked, 2 usage error (nothing ran), 3 bridge unavailable. \`tool\` only works while this ${syntax.shell} call runs, so ${syntax.jobs} that outlive the call get 3.`,
		`- Run independent calls in parallel with ${syntax.parallel}.`,
		...editGuidance(syntax, listed, declared),
		...(listed.length > 0 ? ["Tools:"] : []),
		...listed.flatMap((tool) => [
			`- ${toolLine(tool)}`,
			...(declared.includes(tool.name) || FILE_TOOLS.has(tool.name) ? [] : (guidelines.get(tool.name) ?? []))
				.flatMap((guideline) => (guideline.trim() ? [`  - ${guideline.trim()}`] : [])),
		]),
		...(groups.length > 0 ? [`More tools, by namespace. \`tool --list | ${syntax.search} <word>\` lists them with their flags:`] : []),
		...groups.map(({ name, description, count }) => `- ${name} (${count} tool${count === 1 ? "" : "s"})${description ? `: ${firstLine(description)}` : ""}`),
	];
	return `${base}\n\n${lines.join("\n")}`;
}

/** The sentences of the first line of Pi's `mcp_servers` section that say how `codemode` and `tool_search` reach servers. */
const PI_REACH = /(?: Call the tools of `codemode` servers from codemode scripts\.| Load the tools of `tool_search` servers with `tool_search`\.)+/;

/**
 * Pi's `mcp_servers` section, with its servers reached through `tool`: what it says of `codemode` and `tool_search`
 * points at `tool --list` instead. Text it does not know stays as it is. The result names no shell, so it stays the same
 * whichever Shellmode shell is active.
 */
export function rewriteServersSection(section: string): string {
	return section
		.replace(PI_REACH, " Their tools run through the shell's `tool` command, and `tool --list` finds them.")
		.replace(/^(- \S+) \((?:codemode|tool_search)\)/gm, "$1")
		.replace(/^(- … \d+ more servers?; find their tools with) searchTools\(\)$/m, "$1 `tool --list`");
}

/** A tool as the section and `tool --list` show it: its flags, then the first line of its description. */
function toolLine(tool: ToolSpec): string {
	return `${synopsis(tool)}: ${firstLine(tool.description)}`;
}

/**
 * Points code changes at the edit tool when it is callable, and new files at write. A declared tool is named as itself,
 * and a hidden one by its `tool` form, with a ready-to-copy block example for edit.
 */
function editGuidance(syntax: ShellSyntax, listed: readonly ToolSpec[], declared: readonly string[]): string[] {
	const callable = (name: string) => listed.some((tool) => tool.name === name);
	if (!callable("edit")) return [];
	const named = (name: string, viaTool: string) => (declared.includes(name) ? `the \`${name}\` tool` : viaTool);
	const creates = callable("write") ? `, and create files with ${named("write", syntax.stdin("tool write <path>"))}` : "";
	const guidance = `- Make code changes with ${named("edit", "`tool edit`")}, which keeps the file's line endings and fails loudly when the old text is not found${creates}. Shell commands remain the right tool for mechanical rewrites across many files.`;
	if (declared.includes("edit")) return [guidance];
	return [
		`${guidance} One \`tool edit\` call takes one or more blocks like this:`,
		...syntax.block("tool edit src/app.js", [SEARCH, "const retries = 3;", DIVIDER, "const retries = 5;", REPLACE]),
	];
}

/** Enum choices longer than this show as `<str>`. */
const CHOICES_LIMIT = 40;

/** `name --required <type> [--optional <type>] [--switch]`, from the tool's parameter schema. */
function synopsis(tool: ToolSpec): string {
	const schema = tool.parameters as ObjectSchema;
	const required = new Set(schema.required ?? []);
	const flags = Object.entries(schema.properties ?? {});
	return [
		tool.name,
		...flags.filter(([key]) => required.has(key)).map(([key, property]) => flagSynopsis(key, property)),
		...flags.filter(([key]) => !required.has(key)).map(([key, property]) => `[${flagSynopsis(key, property)}]`),
	].join(" ");
}

function flagSynopsis(key: string, property: PropertySchema): string {
	const kind = flagKind(property);
	if (kind === "boolean") return `--${key}`;
	const choices = kind === "string" && Array.isArray(property.enum) && property.enum.length > 0 ? property.enum.join("|") : "";
	const placeholder = choices !== "" && choices.length <= CHOICES_LIMIT ? choices : PLACEHOLDERS[kind];
	return `--${key} <${placeholder}>`;
}

const PLACEHOLDERS: Record<Exclude<FlagKind, "boolean">, string> = { string: "str", integer: "int", number: "num", json: "json" };

/** Parses `tool` argv against the callable tools. Pure: no call happens here. */
export function parseCommand(argv: readonly string[], stdin: string | undefined, tools: readonly ToolSpec[]): ParsedCommand {
	if (argv.length === 0) return usage(USAGE);
	if (argv.length === 1 && argv[0] === "--help") return { kind: "help" };
	if (argv.length === 1 && argv[0] === "--list") return { kind: "list" };

	const json = argv[0] === "--json";
	const [name, ...rest] = json ? argv.slice(1) : argv;
	if (name === undefined || name.startsWith("-")) return usage(`expected a tool name, got ${name ?? "nothing"}\n${USAGE}`);

	const tool = shellmodeTools(tools).find((candidate) => candidate.name === name);
	if (!tool) return usage(`unknown tool "${name}". Run tool --list`);
	if (rest.length === 1 && rest[0] === "--help") return { kind: "help", tool };

	const schema = tool.parameters as ObjectSchema;
	const operand = readsStdin(argv) ? rest[0]! : undefined;
	const parsed =
		operand === undefined
			? parseFlags(rest, tool.name, schema.properties ?? {})
			: operand === "-"
				? parseStdinArgs(stdin)
				: parseTextForm(tool.name, operand, stdin ?? "");
	if ("error" in parsed) return usage(parsed.error);

	const missing = (schema.required ?? []).filter((key) => !Object.hasOwn(parsed.args, key));
	if (missing.length > 0) {
		return usage(`${tool.name}: missing required ${missing.map((key) => `--${key}`).join(", ")}`);
	}
	return { kind: "call", tool, args: parsed.args, json };
}

/** Runs a parsed command and turns it into the reply the dispatcher prints. Help shows stdin in the shell's syntax. */
export async function runCommand(command: ParsedCommand, tools: readonly ToolSpec[], callTool: CallTool, syntax: ShellSyntax): Promise<BridgeReply> {
	switch (command.kind) {
		case "usage":
			return { exitCode: EXIT.usage, stdout: "", stderr: withNewline(command.message) };
		case "list":
			return { exitCode: EXIT.ok, stdout: withNewline(formatList(shellmodeTools(tools))), stderr: "" };
		case "help":
			return { exitCode: EXIT.ok, stdout: withNewline(command.tool ? formatHelp(command.tool, syntax) : USAGE), stderr: "" };
		case "call": {
			const outcome = await callTool(command.tool.name, command.args);
			const { content, structuredContent } = outcome.result;
			const text =
				command.json && structuredContent !== undefined
					? JSON.stringify(structuredContent)
					: content.map((part) => (part.type === "text" ? part.text : `[image omitted: ${part.mimeType}]`)).join("\n");
			return outcome.isError
				? { exitCode: EXIT.toolError, stdout: "", stderr: withNewline(text) }
				: { exitCode: EXIT.ok, stdout: withNewline(text), stderr: "" };
		}
	}
}

interface PropertySchema {
	type?: unknown;
	enum?: readonly unknown[];
	description?: string;
}

interface ObjectSchema {
	properties?: Record<string, PropertySchema>;
	required?: readonly string[];
}

type FlagKind = "string" | "integer" | "number" | "boolean" | "json";

type ArgsResult = { args: Record<string, unknown> } | { error: string };

function flagKind(schema: PropertySchema): FlagKind {
	switch (schema.type) {
		case "string":
			return "string";
		case "integer":
			return "integer";
		case "number":
			return "number";
		case "boolean":
			return "boolean";
		default:
			return "json";
	}
}

function parseStdinArgs(stdin: string | undefined): ArgsResult {
	try {
		const args: unknown = JSON.parse(stdin ?? "");
		if (typeof args === "object" && args !== null && !Array.isArray(args)) return { args: args as Record<string, unknown> };
		return { error: "stdin must hold one JSON object of arguments" };
	} catch (error) {
		return { error: `stdin is not valid JSON: ${(error as Error).message}` };
	}
}

function parseTextForm(toolName: string, path: string, text: string): ArgsResult {
	const form = TEXT_FORMS.get(toolName);
	if (!form) {
		return { error: `${toolName}: unexpected argument "${path}"; pass --key value flags, or one JSON object on stdin with tool ${toolName} -` };
	}
	const parsed = form.parse(path, text);
	return "error" in parsed ? { error: `${toolName}: ${parsed.error}. Run tool ${toolName} --help` } : parsed;
}

/** Search/replace blocks, one `{ oldText, newText }` each, in order. A marker line always counts as a marker. */
function parseBlocks(text: string): { edits: { oldText: string; newText: string }[] } | { error: string } {
	const edits: { oldText: string; newText: string }[] = [];
	let open: { line: number; search: string[]; replace: string[] | undefined } | undefined;
	for (const [index, line] of text.split(/\r?\n/).entries()) {
		const marker = [SEARCH, DIVIDER, REPLACE].find((candidate) => line.trimEnd() === candidate);
		if (!open) {
			if (marker === SEARCH) open = { line: index + 1, search: [], replace: undefined };
			else if (line.trim() !== "") return { error: `line ${index + 1} is outside a ${SEARCH} ... ${REPLACE} block` };
		} else if (marker === undefined) {
			(open.replace ?? open.search).push(line);
		} else if (marker === DIVIDER && !open.replace) {
			open.replace = [];
		} else if (marker === REPLACE && open.replace) {
			const oldText = open.search.join("\n");
			if (oldText === "") return { error: `the block on line ${open.line} has an empty SEARCH` };
			edits.push({ oldText, newText: open.replace.join("\n") });
			open = undefined;
		} else {
			return { error: `line ${index + 1} is ${marker}, but the block on line ${open.line} has no ${open.replace ? REPLACE : DIVIDER} yet` };
		}
	}
	if (open) return { error: `the block on line ${open.line} has no ${open.replace ? REPLACE : DIVIDER}` };
	if (edits.length === 0) return { error: `no ${SEARCH} ... ${REPLACE} block on stdin` };
	return { edits };
}

function parseFlags(rest: readonly string[], toolName: string, properties: Record<string, PropertySchema>): ArgsResult {
	const args: Record<string, unknown> = {};
	for (let i = 0; i < rest.length; i++) {
		const token = rest[i]!;
		if (token === "-") return { error: "`-` reads all arguments as JSON from stdin and cannot be mixed with flags" };
		if (!token.startsWith("--")) return { error: `unexpected argument "${token}"; pass arguments as --key value` };
		const eq = token.indexOf("=");
		const key = token.slice(2, eq === -1 ? undefined : eq);
		const schema = Object.hasOwn(properties, key) ? properties[key] : undefined;
		if (!schema) {
			return {
				error:
					key === "json"
						? "--json goes before the tool name: tool --json <name> ..."
						: `${toolName}: unknown flag --${key}. Run tool ${toolName} --help`,
			};
		}
		if (Object.hasOwn(args, key)) return { error: `${toolName}: --${key} given more than once` };

		const kind = flagKind(schema);
		let raw: string;
		if (eq !== -1) raw = token.slice(eq + 1);
		else if (kind === "boolean") raw = rest[i + 1] === "true" || rest[i + 1] === "false" ? rest[++i]! : "true";
		else if (i + 1 < rest.length) raw = rest[++i]!;
		else return { error: `${toolName}: --${key} needs a value` };

		const value = parseValue(kind, raw);
		if ("error" in value) return { error: `${toolName}: --${key} ${value.error}` };
		args[key] = value.value;
	}
	return { args };
}

function parseValue(kind: FlagKind, raw: string): { value: unknown } | { error: string } {
	switch (kind) {
		case "string":
			return { value: raw };
		case "integer":
		case "number": {
			const value = raw.trim() === "" ? Number.NaN : Number(raw);
			if (kind === "integer") return Number.isSafeInteger(value) ? { value } : { error: `expects an integer, got "${raw}"` };
			return Number.isFinite(value) ? { value } : { error: `expects a number, got "${raw}"` };
		}
		case "boolean":
			return raw === "true" || raw === "false" ? { value: raw === "true" } : { error: `expects true or false, got "${raw}"` };
		case "json":
			try {
				return { value: JSON.parse(raw) };
			} catch {
				return { error: `expects JSON, got ${raw}` };
			}
	}
}

function formatList(tools: readonly ToolSpec[]): string {
	return tools.map(toolLine).join("\n");
}

function formatHelp(tool: ToolSpec, syntax: ShellSyntax): string {
	const schema = tool.parameters as ObjectSchema;
	const required = new Set(schema.required ?? []);
	const flags = Object.entries(schema.properties ?? {}).flatMap(([key, property]) => {
		const kind = flagKind(property);
		const type = kind === "json" ? `${typeof property.type === "string" ? property.type : "value"} as JSON` : kind;
		const note = required.has(key) ? " (required)" : "";
		// A JSON flag's own schema is the only place a hidden tool's nested arguments show.
		const { description, type: _type, ...shape } = property as Record<string, unknown>;
		const nested = kind === "json" && Object.keys(shape).length > 0 ? [`      ${JSON.stringify({ type: property.type, ...shape })}`] : [];
		return [`  --${key} <${type}>${note}${description ? `  ${description}` : ""}`, ...nested];
	});
	const textForm = TEXT_FORMS.get(tool.name);
	return [
		tool.description.trim(),
		"",
		`Usage: tool [--json] ${tool.name}${flags.length > 0 ? " [flags]" : ""}`,
		...(flags.length > 0 ? ["Flags:", ...flags] : []),
		`Or pass every argument as one JSON object on stdin: ${syntax.stdin(`tool ${tool.name} -`)}`,
		...(textForm ? [textForm.help(syntax)] : []),
	].join("\n");
}

function firstLine(text: string): string {
	return text.trim().split("\n", 1)[0] ?? "";
}

function withNewline(text: string): string {
	return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}

function usage(message: string): ParsedCommand {
	return { kind: "usage", message };
}
