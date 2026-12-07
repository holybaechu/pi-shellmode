import { EXIT, readsStdin } from "./protocol.mjs";
import type { BridgeReply } from "./protocol.mjs";

/** What `tool` needs to know about a callable Pi tool. `ctx.tools` entries satisfy it. */
export interface ToolSpec {
	readonly name: string;
	readonly description: string;
	readonly parameters: object;
}

/** A tool as a command runs it, under the name that follows the command. */
export interface CommandTool extends ToolSpec {
	/** Pi's name for the tool, when the command shows another. */
	readonly piName?: string;
	/** The tool's `promptGuidelines`, which `--help` shows. */
	readonly guidelines?: readonly string[];
}

/** A command on the shell's PATH for one tool namespace, such as an MCP server: `zapier <leaf> ...` runs `mcp__zapier__<leaf>`. */
export interface NamespaceCommand {
	/** What the model types: the namespace's first alias, or a name that does not shadow a command the shell has. */
	readonly command: string;
	/** Pi's name for the namespace, such as `mcp__zapier`. */
	readonly namespace: string;
	/** `leaf` is the tool's name without the namespace's prefix, or its full name when another tool's leaf is the same. */
	readonly tools: readonly { readonly leaf: string; readonly tool: ToolSpec }[];
}

/** A namespace Shellmode may give a command: Pi's name for it, and its first alias. */
export interface NamespaceName {
	readonly namespace: string;
	readonly alias?: string;
}

/** What one command runs: its tools, under the names that follow the command. */
export interface CommandScope {
	readonly command: string;
	readonly tools: readonly CommandTool[];
	/** The namespace commands that `--list` names after the tools. Only `tool` has them. */
	readonly commands: readonly NamespaceCommand[];
}

export type ParsedCommand =
	| { kind: "list" }
	| { kind: "help"; tool?: CommandTool }
	| { kind: "call"; tool: CommandTool; args: Record<string, unknown>; json: boolean }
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

/** Pi's built-in tools. The shell reads, lists, searches and edits files itself, and the rest would recurse or nest an orchestrator. */
const EXCLUDED = new Set(["read", "ls", "grep", "find", "edit", "write", "bash", "powershell", "codemode"]);

export function shellmodeTools(tools: readonly ToolSpec[]): ToolSpec[] {
	return tools.filter((tool) => !EXCLUDED.has(tool.name));
}

/**
 * `tool`'s scope: the tools of no namespace, and the namespace commands. `commands` maps each namespace that has a command
 * to it, and its tools move there. The tools of a namespace without a command reach no command.
 */
export function splitTools(
	tools: readonly ToolSpec[],
	namespaceOf: (name: string) => string | undefined,
	commands: ReadonlyMap<string, string>,
): CommandScope {
	const own: ToolSpec[] = [];
	const namespaced = new Map([...commands].map(([namespace, command]) => [namespace, { command, namespace, tools: [] as ToolSpec[] }]));
	for (const tool of shellmodeTools(tools)) {
		const namespace = namespaceOf(tool.name);
		if (namespace === undefined) own.push(tool);
		else namespaced.get(namespace)?.tools.push(tool);
	}
	return {
		command: "tool",
		tools: own,
		commands: [...namespaced.values()].map(({ command, namespace, tools }) => ({ command, namespace, tools: leaves(tools, namespace) })),
	};
}

/**
 * A namespace command's scope: its tools under their leaf names. `guidelinesOf` gives a tool's `promptGuidelines` by Pi's
 * name, for `--help`.
 */
export function namespaceScope({ command, tools }: NamespaceCommand, guidelinesOf: (name: string) => readonly string[] = () => []): CommandScope {
	return { command, tools: tools.map(({ leaf, tool }) => ({ ...tool, name: leaf, piName: tool.name, guidelines: guidelinesOf(tool.name) })), commands: [] };
}

/**
 * Each tool of `namespace` under its leaf name. Tools whose leaves are the same keep their full names, so no name runs two
 * tools, and so does a tool whose leaf is empty or reads as a flag.
 */
function leaves(tools: readonly ToolSpec[], namespace: string): NamespaceCommand["tools"] {
	const named = tools.map((tool) => {
		const leaf = leafName(tool.name, namespace);
		return { leaf: leaf === "" || leaf.startsWith("-") ? tool.name : leaf, tool };
	});
	// Each pass gives at least one more tool its full name, which it then keeps, or ends.
	for (;;) {
		const shared = new Set(named.map(({ leaf }) => leaf).filter((leaf, index, all) => all.indexOf(leaf) !== index));
		const renamed = named.filter(({ leaf, tool }) => shared.has(leaf) && leaf !== tool.name);
		if (renamed.length === 0) return named;
		for (const entry of renamed) entry.leaf = entry.tool.name;
	}
}

/** `mcp__zapier__find` in `mcp__zapier` is `find`. Tool names spell the namespace with `_` for other characters, as Pi's MCP names do. */
function leafName(name: string, namespace: string): string {
	const prefix = `${namespace.replace(/[^A-Za-z0-9_]/g, "_")}__`;
	return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** A namespace's command, which the section shows as one line. */
export interface ToolGroup {
	/** The command. */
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
	/** The section's `<call> -` form, before its colon, where `call` is `tool <name>` or `<command> <tool>`. */
	jsonForm(call: string): string;
	/** Says where the exit code is, before the codes. */
	readonly exitCode: string;
	/** What can outlive the shell call. */
	readonly jobs: string;
	/** How to run independent calls in parallel. */
	readonly parallel: string;
	/** `command` with text on its stdin, in a line of prose: an inline code span, or prose around one. */
	stdin(command: string): string;
}

export const BASH_SYNTAX: ShellSyntax = {
	shell: "bash",
	mixes: "pipes, loops, and other CLIs",
	jsonForm: (call) => `\`${call} - <<'EOF'\` followed by one JSON object of all arguments and \`EOF\``,
	exitCode: "Exit codes:",
	jobs: "background jobs",
	parallel: "`&` and `wait`, or `xargs -P`",
	stdin: (command) => `\`${command} <<'EOF'\``,
};

/** PowerShell 7, `pwsh.exe`, which Pi prefers. */
export const PWSH_SYNTAX: ShellSyntax = {
	shell: "powershell",
	mixes: "pipelines, loops, and other commands",
	jsonForm: (call) => `A here-string piped to \`${call} -\`, holding one JSON object of all arguments`,
	exitCode: "`$LASTEXITCODE` holds the exit code:",
	jobs: "jobs",
	parallel: "`ForEach-Object -Parallel`",
	stdin: (command) => `a here-string piped to \`${command}\``,
};

/** Windows PowerShell 5.1, which Pi starts when it finds no PowerShell 7. It has no `ForEach-Object -Parallel`. */
export const WINDOWS_POWERSHELL_SYNTAX: ShellSyntax = {
	...PWSH_SYNTAX,
	parallel: "`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
};

function usageOf(command: string): string {
	const forms: [string, string][] = [
		[`${command} [--json] <name> [--key value | --key=value]...`, ""],
		[`${command} [--json] <name> -`, "all arguments as one JSON object on stdin"],
		[`${command} <name> --help`, "the tool's flags"],
		[`${command} --list`, "callable tools, with their flags"],
	];
	const width = `${command} [--json] <name> -`.length + 8;
	return ["Usage:", ...forms.map(([form, note]) => `  ${note ? form.padEnd(width) + note : form}`)].join("\n");
}

/**
 * The shell's description followed by its Shellmode section, or `base` alone when no command has a tool to call.
 * `tools` are `tool`'s. `declared` names the tools whose declarations the model also sees, so the section does not repeat
 * their guidelines. `guidelines` holds the tools' `promptGuidelines`, by name. The system prompt leaves them out for
 * undeclared tools, so the section shows those under the tool's line. Each of `groups`, a namespace's command, gets one
 * line after the tools.
 */
export function describeShell(
	syntax: ShellSyntax,
	base: string,
	tools: readonly ToolSpec[],
	declared: readonly string[],
	guidelines: ReadonlyMap<string, readonly string[]>,
	groups: readonly ToolGroup[] = [],
): string {
	if (tools.length === 0 && groups.length === 0) return base;
	// With tools of its own, the section teaches `tool`, and the namespaces' commands work alike. Without, it teaches them.
	const own = tools.length > 0;
	const [call, json] = own ? ["tool <name>", "tool --json <name>"] : ["<command> <tool>", "<command> --json <tool>"];
	const lines = [
		own
			? `This shell has a \`tool\` command that runs Pi tools, so tool calls mix with ${syntax.mixes}.`
			: `Each command below runs the tools of one namespace, such as an MCP server, so tool calls mix with ${syntax.mixes}.`,
		`- \`${call} --key value\` or \`--key=value\`, with the flags ${own ? "each tool lists below" : "`<command> --list` lists"}. \`<json>\` takes JSON, and a bare boolean flag means true.`,
		`- ${syntax.jsonForm(call)}: use it for nested values. It cannot be mixed with flags.`,
		`- \`${json} ...\` prints the tool's structured output as JSON when it has one. \`${call} --help\` describes a tool and its flags.`,
		`- Output goes to stdout and errors to stderr. ${syntax.exitCode} 0 ok, 1 the tool failed or was blocked, 2 usage error (nothing ran), 3 bridge unavailable. ${own ? "`tool` only works" : "A command only works"} while this ${syntax.shell} call runs, so ${syntax.jobs} that outlive the call get 3.`,
		`- Run independent calls in parallel with ${syntax.parallel}.`,
		...(own ? ["Tools:"] : []),
		...tools.flatMap((tool) => [
			`- ${toolLine(tool)}`,
			...(declared.includes(tool.name) ? [] : items(guidelines.get(tool.name) ?? [], "  ")),
		]),
		...(groups.length === 0
			? []
			: own
				? ["Each namespace below is a command that works like `tool`: `<command> --list` lists its tools with their flags, and `<command> <tool> --key value` runs one."]
				: ["Commands:"]),
		...groups.map(({ name, description, count }) => `- ${name} (${count} tool${count === 1 ? "" : "s"})${description ? `: ${firstLine(description)}` : ""}`),
	];
	return `${base}\n\n${lines.join("\n")}`;
}

/** The sentences of the first line of Pi's `mcp_servers` section that say how `codemode` and `tool_search` reach servers. */
const PI_REACH = /(?: Call the tools of `codemode` servers from codemode scripts\.| Load the tools of `tool_search` servers with `tool_search`\.)+/;

/** A server's line in Pi's `mcp_servers` section, which names its namespace and how Pi reaches its tools. */
const SERVER_LINE = /^- (\S+) \((?:codemode|tool_search)\)/gm;

/** The servers Pi's `mcp_servers` section lists. */
export function sectionServers(section: string): NamespaceName[] {
	return [...section.matchAll(SERVER_LINE)].map(([, namespace = ""]) => ({ namespace }));
}

/**
 * Pi's `mcp_servers` section, with each server reached through its command: each server line names its command, and
 * once every server has one, what it says of `codemode` and `tool_search` points at the commands instead. `commandOf`
 * gives a namespace's command. Text it does not know stays as it is. The result names no shell, so it stays the same
 * whichever Shellmode shell is active.
 */
export function rewriteServersSection(section: string, commandOf: (namespace: string) => string | undefined): string {
	const lines = section.replace(SERVER_LINE, (line, namespace: string) => {
		const command = commandOf(namespace);
		return command ? `- ${command}` : line;
	});
	if (!sectionServers(section).every(({ namespace }) => commandOf(namespace))) return lines;
	return lines
		.replace(PI_REACH, " Each server below is a shell command: `<server> --list` lists its tools with their flags, `<server> <tool> --key value` runs one, and `<server> <tool> --help` describes it.")
		.replace(/^(- … \d+ more servers?; find their tools with) searchTools\(\)$/m, "$1 `tool --list`");
}

/** A tool as the section and `tool --list` show it: its flags, then the first line of its description. */
function toolLine(tool: ToolSpec): string {
	return `${synopsis(tool)}: ${firstLine(tool.description)}`;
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

/** Parses a command's argv against the tools it runs. Pure: no call happens here. */
export function parseCommand(argv: readonly string[], stdin: string | undefined, { command, tools }: CommandScope): ParsedCommand {
	if (argv.length === 0) return usage(usageOf(command));
	if (argv.length === 1 && argv[0] === "--help") return { kind: "help" };
	if (argv.length === 1 && argv[0] === "--list") return { kind: "list" };

	const json = argv[0] === "--json";
	const [name, ...rest] = json ? argv.slice(1) : argv;
	if (name === undefined || name.startsWith("-")) return usage(`expected a tool name, got ${name ?? "nothing"}\n${usageOf(command)}`);

	const tool = tools.find((candidate) => candidate.name === name);
	if (!tool) return usage(`unknown tool "${name}". Run ${command} --list`);
	if (rest.length === 1 && rest[0] === "--help") return { kind: "help", tool };

	const schema = tool.parameters as ObjectSchema;
	const parsed = readsStdin(argv) ? parseStdinArgs(stdin) : parseFlags(rest, command, tool.name, schema.properties ?? {});
	if ("error" in parsed) return usage(parsed.error);

	const missing = (schema.required ?? []).filter((key) => !Object.hasOwn(parsed.args, key));
	if (missing.length > 0) {
		return usage(`${tool.name}: missing required ${missing.map((key) => `--${key}`).join(", ")}`);
	}
	return { kind: "call", tool, args: parsed.args, json };
}

/**
 * Runs a parsed command of `scope` and turns it into the reply the dispatcher prints. `callTool` gets Pi's name for the
 * tool. Help shows stdin in the shell's syntax.
 */
export async function runCommand(command: ParsedCommand, scope: CommandScope, callTool: CallTool, syntax: ShellSyntax): Promise<BridgeReply> {
	switch (command.kind) {
		case "usage":
			return { exitCode: EXIT.usage, stdout: "", stderr: withNewline(command.message) };
		case "list":
			return { exitCode: EXIT.ok, stdout: withNewline(formatList(scope)), stderr: "" };
		case "help":
			return { exitCode: EXIT.ok, stdout: withNewline(command.tool ? formatHelp(command.tool, syntax, scope.command) : usageOf(scope.command)), stderr: "" };
		case "call": {
			const outcome = await callTool(command.tool.piName ?? command.tool.name, command.args);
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

function parseFlags(rest: readonly string[], command: string, toolName: string, properties: Record<string, PropertySchema>): ArgsResult {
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
						? `--json goes before the tool name: ${command} --json <name> ...`
						: `${toolName}: unknown flag --${key}. Run ${command} ${toolName} --help`,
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

/** The scope's tools, each with its guidelines, then each namespace command that has tools. */
function formatList({ tools, commands }: CommandScope): string {
	return [
		...tools.flatMap((tool) => [toolLine(tool), ...items(tool.guidelines ?? [], "  ")]),
		...commands.flatMap(({ command, tools: { length } }) =>
			length === 0 ? [] : [`${command}: ${length} tool${length === 1 ? "" : "s"}. ${command} --list lists ${length === 1 ? "it" : "them"}`],
		),
	].join("\n");
}

function formatHelp(tool: CommandTool, syntax: ShellSyntax, command: string): string {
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
	return [
		tool.description.trim(),
		...items(tool.guidelines ?? []),
		"",
		`Usage: ${command} [--json] ${tool.name}${flags.length > 0 ? " [flags]" : ""}`,
		...(flags.length > 0 ? ["Flags:", ...flags] : []),
		`Or pass every argument as one JSON object on stdin: ${syntax.stdin(`${command} ${tool.name} -`)}`,
	].join("\n");
}

/** `guidelines` as list items after `indent`, leaving out the blank ones. */
function items(guidelines: readonly string[], indent = ""): string[] {
	return guidelines.flatMap((guideline) => (guideline.trim() ? [`${indent}- ${guideline.trim()}`] : []));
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
