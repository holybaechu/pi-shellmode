import { EXIT } from "./protocol.mjs";
import type { BridgeReply } from "./protocol.mjs";
import type { Printed } from "./render.ts";

/** What the command needs to know about a callable Pi tool. `ctx.tools` entries satisfy it. */
export interface ToolSpec {
	readonly name: string;
	readonly description: string;
	readonly parameters: object;
}

/** A tool as the command runs it, under the name that follows its group. */
export interface CommandTool extends ToolSpec {
	/** Pi's name for the tool, when the command shows another. */
	readonly piName?: string;
	/** The tool's `promptGuidelines`, which the description section, `--list` and `--help` show. */
	readonly guidelines?: readonly string[];
	/** Whether the tool is an MCP server's, whose structured output Pi gives as the server's whole call result. */
	readonly mcp?: boolean;
}

/** The group of the tools of no namespace. */
const TOOLS_GROUP = "tools";

/** The tools that `<command> <group> <tool>` runs: those of no namespace, or of one, such as an MCP server. */
export interface Group {
	/** The word that follows the command: {@link TOOLS_GROUP}, or the namespace's (see {@link groupNames}). */
	readonly name: string;
	/** Pi's name for the namespace, such as `mcp__zapier`. {@link TOOLS_GROUP} has none. */
	readonly namespace?: string;
	/** Each tool of a namespace under its name without the namespace's prefix, or its full name when another tool's is the same. */
	readonly tools: readonly CommandTool[];
}

/** A namespace the command may run: Pi's name for it, and its first alias. */
export interface NamespaceName {
	readonly namespace: string;
	readonly alias?: string;
}

/** What the command runs: its groups. */
export interface CommandScope {
	readonly command: string;
	readonly groups: readonly Group[];
}

/** One group's tools, as `<command> <group>` runs them. */
export interface GroupScope {
	/** What the model types before a tool's name, such as `shellmode zapier`. */
	readonly command: string;
	readonly tools: readonly CommandTool[];
}

export type ParsedCommand =
	| { kind: "list"; scope: CommandScope | GroupScope }
	| { kind: "help"; scope: CommandScope | GroupScope; tool?: CommandTool }
	/** `args` are what the tool gets, and `typed` the text the shell passed for each flag given, unparsed. */
	| { kind: "call"; tool: CommandTool; args: Record<string, unknown>; typed: Readonly<Record<string, string>>; json: boolean }
	| { kind: "usage"; message: string };

/** The part of a nested call's outcome that the command prints. `ctx.executeTool()` results satisfy it. */
export interface CallOutcome {
	readonly isError: boolean;
	readonly result: {
		/** Text and images, and any other part a tool returns, which the command prints as JSON. */
		readonly content: ReadonlyArray<{ readonly type: string; readonly text?: unknown; readonly data?: unknown; readonly mimeType?: unknown }>;
		readonly structuredContent?: unknown;
	};
}

export interface Image {
	readonly type: "image";
	readonly data: string;
	readonly mimeType: string;
}

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<CallOutcome>;

/** Takes an image of a nested call's result for the shell call's own result, and returns the line printed in its place. */
export type AttachImage = (image: Image) => string;

/** Takes what a nested call printed, and the text the shell passed for each of its flags. */
export type ReportPrinted = (printed: Printed) => void;

/** Pi's built-in tools. The shell reads, lists, searches and edits files itself, and the rest would recurse or nest an orchestrator. */
const EXCLUDED = new Set(["read", "ls", "grep", "find", "edit", "write", "bash", "powershell", "codemode"]);

export function shellmodeTools<T extends { readonly name: string }>(tools: readonly T[]): T[] {
	return tools.filter((tool) => !EXCLUDED.has(tool.name));
}

/** Whether a namespace's group may take `name`: one word that is no flag, and not {@link TOOLS_GROUP}. */
function groupName(name: string): boolean {
	return /^\w[\w-]*$/.test(name) && name !== TOOLS_GROUP;
}

/**
 * Each namespace's group name, by Pi's name for it. A namespace takes its own name (an MCP server's name as its tools
 * spell it, such as `ci_runs`, else the namespace's first alias or name) when {@link groupName} allows it, it is not
 * `taken` by an earlier group, and no other namespace wants it, as its own name or as Pi's. Otherwise it takes Pi's name
 * for it, such as `mcp__ci_runs`, which no other namespace has, when that is allowed and not taken. Else it has no group.
 */
export function groupNames(namespaces: readonly NamespaceName[], taken: ReadonlySet<string> = new Set()): Map<string, string> {
	const unique = [...new Map(namespaces.map((namespace) => [namespace.namespace, namespace])).values()];
	const wanted = new Map<string, number>();
	for (const namespace of unique) {
		for (const name of new Set([ownName(namespace), namespace.namespace])) wanted.set(name, (wanted.get(name) ?? 0) + 1);
	}
	const free = (name: string) => groupName(name) && !taken.has(name);
	const names = new Map<string, string>();
	for (const namespace of unique) {
		const own = ownName(namespace);
		const name = free(own) && wanted.get(own) === 1 ? own : free(namespace.namespace) ? namespace.namespace : undefined;
		if (name !== undefined) names.set(namespace.namespace, name);
	}
	return names;
}

function ownName({ namespace, alias }: NamespaceName): string {
	return namespace.startsWith("mcp__") ? namespace.slice("mcp__".length) : (alias ?? namespace);
}

/**
 * The command's scope: {@link TOOLS_GROUP} with the tools of no namespace, then the group of each namespace `names`
 * names, with its tools. The tools of a namespace without a name are in no group. `guidelinesOf` gives a tool's
 * `promptGuidelines` by Pi's name, for the description section, `--list` and `--help`.
 */
export function splitTools(
	command: string,
	tools: readonly ToolSpec[],
	namespaceOf: (name: string) => string | undefined,
	names: ReadonlyMap<string, string>,
	guidelinesOf: (name: string) => readonly string[] = () => [],
): CommandScope {
	const own: CommandTool[] = [];
	const namespaced = new Map([...names].map(([namespace, name]) => [namespace, { name, tools: [] as ToolSpec[] }]));
	for (const tool of shellmodeTools(tools)) {
		const namespace = namespaceOf(tool.name);
		if (namespace !== undefined) namespaced.get(namespace)?.tools.push(tool);
		else own.push({ ...tool, guidelines: guidelinesOf(tool.name) });
	}
	const groups = [...namespaced].map(([namespace, { name, tools }]): Group => ({
		name,
		namespace,
		tools: leaves(tools, namespace).map(({ leaf, tool }) => ({ ...tool, name: leaf, piName: tool.name, guidelines: guidelinesOf(tool.name), mcp: namespace.startsWith("mcp__") })),
	}));
	return { command, groups: [{ name: TOOLS_GROUP, tools: own }, ...groups] };
}

/** Each tool of `namespace` under its leaf name. Tools whose leaves are the same keep their full names, so no name runs two tools. */
function leaves(tools: readonly ToolSpec[], namespace: string): { leaf: string; tool: ToolSpec }[] {
	const named = tools.map((tool) => ({ leaf: leafName(tool.name, namespace), tool }));
	// Each pass gives at least one more tool its full name, which it then keeps, or ends.
	for (;;) {
		const shared = new Set(named.map(({ leaf }) => leaf).filter((leaf, index, all) => all.indexOf(leaf) !== index));
		const renamed = named.filter(({ leaf, tool }) => shared.has(leaf) && leaf !== tool.name);
		if (renamed.length === 0) return named;
		for (const entry of renamed) entry.leaf = entry.tool.name;
	}
}

/**
 * `mcp__zapier__find` in `mcp__zapier` is `find`. Tool names spell the namespace with `_` for other characters, as Pi's MCP
 * names do. A leaf that is empty or reads as a flag, which no command could run, is the full name.
 */
function leafName(name: string, namespace: string): string {
	const prefix = `${namespace.replace(/[^A-Za-z0-9_]/g, "_")}__`;
	const leaf = name.startsWith(prefix) ? name.slice(prefix.length) : name;
	return /^[^-]/.test(leaf) ? leaf : name;
}

/** A namespace's group, which the section shows as one line. */
export interface ToolGroup {
	readonly name: string;
	readonly description?: string;
	readonly count: number;
}

/** The shell tools Shellmode overrides. */
export type Shell = "bash" | "powershell";

/** How the Shellmode section writes one shell's code. */
export interface ShellSyntax {
	readonly shell: Shell;
	/** What tool calls mix with. */
	readonly mixes: string;
	/** How to run independent calls in parallel. */
	readonly parallel: string;
}

export const BASH_SYNTAX: ShellSyntax = {
	shell: "bash",
	mixes: "pipes, loops, and other CLIs",
	parallel: "`&` and `wait`",
};

/** PowerShell 7, `pwsh.exe`, which Pi prefers. */
export const PWSH_SYNTAX: ShellSyntax = {
	shell: "powershell",
	mixes: "pipelines, loops, and other commands",
	parallel: "`ForEach-Object -Parallel`",
};

/** Windows PowerShell 5.1, which Pi starts when it finds no PowerShell 7. It has no `ForEach-Object -Parallel`. */
export const WINDOWS_POWERSHELL_SYNTAX: ShellSyntax = {
	...PWSH_SYNTAX,
	parallel: "`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
};

function usageOf(scope: CommandScope | GroupScope): string {
	const { command } = scope;
	const top = "groups" in scope;
	const group = top ? "<group> " : "";
	const forms: [string, string][] = [
		[`${command} [--json] ${group}<tool> [--key value | --key=value]...`, ""],
		[`${command} ${group}<tool> --help`, "the tool's flags"],
		[`${command} ${group}--list`, "the group's tools, with their flags"],
		...(top ? ([[`${command} --list`, `the groups: ${TOOLS_GROUP}, then one per server`]] satisfies [string, string][]) : []),
	];
	const width = Math.max(...forms.map(([form, note]) => (note ? form.length : 0))) + 4;
	return ["Usage:", ...forms.map(([form, note]) => `  ${note ? form.padEnd(width) + note : form}`)].join("\n");
}

/**
 * The shell's description followed by its Shellmode section, or `base` alone when the command has no tool to call.
 * `tools` are those of {@link TOOLS_GROUP}, which the section lists. `declared` names the tools whose declarations the
 * model also sees, so the section does not repeat their guidelines. The system prompt leaves the guidelines of
 * undeclared tools out, so the section shows those under the tool's line. Each of `groups`, a namespace's group, gets
 * one line.
 */
export function describeShell(
	syntax: ShellSyntax,
	command: string,
	base: string,
	tools: readonly CommandTool[],
	declared: readonly string[],
	groups: readonly ToolGroup[] = [],
): string {
	if (tools.length === 0 && groups.length === 0) return base;
	const call = `${command} <group> <tool>`;
	const flags = tools.length === 0 ? `\`${command} <group> --list\` lists` : groups.length === 0 ? "each tool lists below" : `each tool lists, below or in \`${command} <group> --list\``;
	const lines = [
		`In this shell, \`${command}\` runs Pi tools, so tool calls mix with ${syntax.mixes}.`,
		`- \`${call} --key value\`, with the flags ${flags}. \`<json>\` flags take JSON.`,
		`- \`${call} --help\` describes a tool. \`${command} --json <group> <tool> ...\` prints its structured output as JSON.`,
		"- A call's JSON result is shown compactly wherever the output prints it whole. Pipes, files and variables hold the exact JSON.",
		`- Errors go to stderr with a nonzero exit code. \`${command}\` works only while this ${syntax.shell} call runs.`,
		`- Run independent calls in parallel with ${syntax.parallel}.`,
		"Groups:",
		...(tools.length === 0 ? [] : [`- ${TOOLS_GROUP} (${count(tools.length)}):`]),
		...tools.flatMap((tool) => [
			`  - ${toolLine(tool)}`,
			...(declared.includes(tool.name) ? [] : items(tool.guidelines ?? [], "    ")),
		]),
		...groups.map(({ name, description, count: tools }) => `- ${name} (${count(tools)})${description ? `: ${firstLine(description)}` : ""}`),
	];
	return `${base}\n\n${lines.join("\n")}`;
}

/** `1 tool`, `2 tools`. */
function count(tools: number): string {
	return `${tools} tool${tools === 1 ? "" : "s"}`;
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
 * Pi's `mcp_servers` section, with each server reached through `command`: each server line names the server's group,
 * and once every server has one, what it says of `codemode` and `tool_search` points at `command` instead. `nameOf`
 * gives a namespace's group name. Text it does not know stays as it is. The result names no shell, so it stays the
 * same whichever Shellmode shell is active.
 */
export function rewriteServersSection(section: string, command: string, nameOf: (namespace: string) => string | undefined): string {
	const lines = section.replace(SERVER_LINE, (line, namespace: string) => (nameOf(namespace) ? `- ${nameOf(namespace)}` : line));
	if (!sectionServers(section).every(({ namespace }) => nameOf(namespace))) return lines;
	return lines
		.replace(
			PI_REACH,
			` Each server below is a group of the \`${command}\` shell command: \`${command} <server> --list\` lists its tools with their flags, \`${command} <server> <tool> --key value\` runs one, and \`${command} <server> <tool> --help\` describes it.`,
		)
		.replace(/^(- … \d+ more servers?; find their tools with) searchTools\(\)$/m, `$1 \`${command} --list\``);
}

/** A tool as the section and `--list` show it: its flags, then the first line of its description. */
function toolLine(tool: ToolSpec): string {
	return `${synopsis(tool)}: ${firstLine(tool.description)}`;
}

/** In the section and `--list`, choices longer than this show as their type, such as `<str>`. `--help` shows them all. */
const CHOICES_LIMIT = 40;

/** `name --required <type> [--optional <type>] [--switch]`, from the tool's parameter schema. */
function synopsis(tool: ToolSpec): string {
	const flags = flagsOf(tool.parameters as ObjectSchema);
	return [
		tool.name,
		...flags.filter(({ required }) => required).map(flagSynopsis),
		...flags.filter(({ required }) => !required).map((flag) => `[${flagSynopsis(flag)}]`),
	].join(" ");
}

function flagSynopsis({ key, kind, choices }: Flag): string {
	if (kind === "boolean") return `--${key}`;
	const listed = choiceList(choices);
	return `--${key} <${listed !== undefined && listed.length <= CHOICES_LIMIT ? listed : PLACEHOLDERS[kind]}>`;
}

/** `a|b|c`, or undefined when there are none or one would not read plainly there, as `a|b`, ``, ` a` or a newline would not. */
function choiceList(choices: readonly unknown[]): string | undefined {
	const words = choices.map(String);
	return words.length > 0 && words.every((word) => /^[^\s|<>](?:[^|<>\p{Cc}]*[^\s|<>])?$/u.test(word)) ? words.join("|") : undefined;
}

const PLACEHOLDERS: Record<Exclude<FlagKind, "boolean">, string> = { string: "str", integer: "int", number: "num", json: "json" };

/**
 * Parses the command's argv, `[--json] <group> [--json] <tool> ...`, against its groups. Pure: no call happens here.
 */
export function parseCommand(argv: readonly string[], scope: CommandScope): ParsedCommand {
	const { command, groups } = scope;
	const words = leading(argv, scope, "group");
	if (!Array.isArray(words)) return words;
	const [json, name, rest] = words;
	const group = groups.find((candidate) => candidate.name === name);
	if (!group) return usage(unknownGroup(name, scope));
	const parsed = parseGroupCommand(rest, { command: `${command} ${group.name}`, tools: group.tools });
	return parsed.kind === "call" ? { ...parsed, json: parsed.json || json } : parsed;
}

/** Parses `[--json] <tool> ...` against one group's tools. A required argument left out gets its flag's `fill`. */
function parseGroupCommand(argv: readonly string[], scope: GroupScope): ParsedCommand {
	const { command, tools } = scope;
	const words = leading(argv, scope, "tool");
	if (!Array.isArray(words)) return words;
	const [json, name, rest] = words;
	const tool = tools.find((candidate) => candidate.name === name);
	if (!tool) return usage([`unknown tool "${name}" of ${command}`, ...(tools.length > 0 ? [`Tools: ${tools.map(({ name }) => name).join(", ")}`] : [])].join("\n"));
	if (rest.length === 1 && rest[0] === "--help") return { kind: "help", scope, tool };

	const schema = tool.parameters as ObjectSchema;
	const flags = flagsOf(schema);
	const parsed = parseFlags(rest, command, tool.name, flags);
	if ("error" in parsed) return usage(parsed.error);

	const absent = (schema.required ?? []).filter((key) => !Object.hasOwn(parsed.args, key));
	const fills = absent.map((key) => [key, flags.find((flag) => flag.key === key)?.fill] as const);
	const missing = fills.flatMap(([key, fill]) => (fill ? [] : [`--${key}`]));
	if (missing.length > 0) return usage(`${tool.name}: missing required ${missing.join(", ")}`);
	const args = { ...parsed.args, ...Object.fromEntries(fills.map(([key, fill]) => [key, structuredClone(fill?.value)])) };
	return { kind: "call", tool, args, typed: parsed.texts, json };
}

/** `--list`, `--help`, or a usage error for argv that names no group or tool, else `[json, name, rest]`. */
function leading(argv: readonly string[], scope: CommandScope | GroupScope, noun: string): ParsedCommand | [boolean, string, readonly string[]] {
	if (argv.length === 0) return usage(usageOf(scope));
	if (argv.length === 1 && argv[0] === "--help") return { kind: "help", scope };
	if (argv.length === 1 && argv[0] === "--list") return { kind: "list", scope };
	const json = argv[0] === "--json";
	const [name, ...rest] = json ? argv.slice(1) : argv;
	if (name === undefined || name.startsWith("-")) return usage(`expected a ${noun} name, got ${name ?? "nothing"}\n${usageOf(scope)}`);
	return [json, name, rest];
}

/** The error for a first word that names no group, with the groups. */
function unknownGroup(name: string, { groups }: CommandScope): string {
	const listed = groups.filter(({ tools }) => tools.length > 0);
	return [`unknown group "${name}"`, ...(listed.length > 0 ? [`Groups: ${listed.map((group) => group.name).join(", ")}`] : [])].join("\n");
}

/**
 * Runs a parsed command and turns it into the reply the dispatcher prints. `callTool` gets Pi's name for the tool,
 * `attach` each image of its result, and `report` what a call printed, for its view (src/render.ts).
 */
export async function runCommand(command: ParsedCommand, callTool: CallTool, attach: AttachImage, report: ReportPrinted = () => {}): Promise<BridgeReply> {
	switch (command.kind) {
		case "usage":
			return { exitCode: EXIT.usage, stdout: "", stderr: withNewline(command.message) };
		case "list":
			return { exitCode: EXIT.ok, stdout: withNewline(formatList(command.scope)), stderr: "" };
		case "help":
			return { exitCode: EXIT.ok, stdout: withNewline(command.tool ? formatHelp(command.tool, command.scope.command) : usageOf(command.scope)), stderr: "" };
		case "call": {
			const outcome = await callTool(command.tool.piName ?? command.tool.name, command.args);
			const { content, structuredContent } = outcome.result;
			const printed = withNewline(
				command.json && structuredContent !== undefined ? jsonOf(structuredContent, command.tool.mcp === true) : content.map((part) => partText(part, attach)).join("\n"),
			);
			report({ raw: printed, args: command.typed });
			return outcome.isError ? { exitCode: EXIT.toolError, stdout: "", stderr: printed } : { exitCode: EXIT.ok, stdout: printed, stderr: "" };
		}
	}
}

/**
 * What `--json` prints of a tool's structured output. For an MCP tool, Pi gives the whole call result, and the data is
 * its own `structuredContent`, else the JSON its one text part holds, as the server wrote it.
 */
function jsonOf(structured: unknown, mcp: boolean): string {
	if (mcp && isCallResult(structured)) {
		if (structured.structuredContent !== undefined) return JSON.stringify(structured.structuredContent);
		const [part, ...rest] = structured.content;
		if (rest.length === 0 && part?.type === "text" && typeof part.text === "string" && isJson(part.text)) return part.text;
	}
	return JSON.stringify(structured);
}

function isJson(text: string): boolean {
	try {
		JSON.parse(text);
		return true;
	} catch {
		return false;
	}
}

/** An MCP call result: an object whose `content` is an array of typed parts. */
function isCallResult(value: unknown): value is { content: CallOutcome["result"]["content"]; structuredContent?: unknown } {
	if (typeof value !== "object" || value === null || !("content" in value) || !Array.isArray(value.content)) return false;
	return value.content.every((part: unknown) => typeof part === "object" && part !== null && "type" in part && typeof part.type === "string");
}

/** A text part's text, the line printed in place of an image with data, or any other part as JSON. */
function partText(part: CallOutcome["result"]["content"][number], attach: AttachImage): string {
	const { type, text, data, mimeType } = part;
	if (type === "text" && typeof text === "string") return text;
	if (type === "image" && typeof data === "string" && typeof mimeType === "string") return attach({ type, data, mimeType });
	return JSON.stringify(part);
}

interface PropertySchema {
	type?: unknown;
	enum?: readonly unknown[];
	const?: unknown;
	anyOf?: readonly PropertySchema[];
	oneOf?: readonly PropertySchema[];
	allOf?: readonly PropertySchema[];
	$ref?: string;
	nullable?: boolean;
	default?: unknown;
	description?: string;
}

interface ObjectSchema {
	properties?: Record<string, PropertySchema>;
	required?: readonly string[];
}

/** Whether `schema` accepts null. Its local `$ref`s point into `root`, the tool's parameter schema. */
function acceptsNull(schema: unknown, root: object): boolean {
	return nullity(schema, root, new Set()) === "accepts";
}

/** What a schema says of null: a keyword rejects it, or one accepts it and none rejects it, or none speaks of it, as in `{}`. */
type Nullity = "rejects" | "accepts" | "silent";

/** Every keyword must allow null, and of `anyOf` and `oneOf` one branch must. `seen` holds the `$ref`s followed. */
function nullity(schema: unknown, root: object, seen: ReadonlySet<string>): Nullity {
	if (typeof schema !== "object" || schema === null) return "silent";
	const { type, nullable, enum: choices, anyOf, oneOf, allOf, $ref } = schema as PropertySchema;
	const said: Nullity[] = [];
	const says = (accepts: boolean) => said.push(accepts ? "accepts" : "rejects");
	if (type !== undefined) says(nullable === true || type === "null" || (Array.isArray(type) && type.includes("null")));
	else if (nullable === true) says(true);
	if (Array.isArray(choices)) says(choices.includes(null));
	if (Object.hasOwn(schema, "const")) says((schema as PropertySchema).const === null);
	for (const branches of [anyOf, oneOf]) if (Array.isArray(branches)) said.push(some(branches.map((branch) => nullity(branch, root, seen))));
	if (Array.isArray(allOf)) said.push(every(allOf.map((branch) => nullity(branch, root, seen))));
	if (typeof $ref === "string" && !seen.has($ref)) said.push(nullity(resolveRef($ref, root), root, new Set([...seen, $ref])));
	return every(said);
}

function every(said: readonly Nullity[]): Nullity {
	return said.includes("rejects") ? "rejects" : said.includes("accepts") ? "accepts" : "silent";
}

function some(said: readonly Nullity[]): Nullity {
	return said.includes("accepts") ? "accepts" : said.includes("silent") ? "silent" : "rejects";
}

/** What a local `$ref`, such as `#/$defs/Status` or `#/definitions/Status`, points at in `root`. */
function resolveRef(ref: string, root: object): unknown {
	if (!ref.startsWith("#/")) return undefined;
	return ref
		.slice(2)
		.split("/")
		.map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
		.reduce<unknown>((node, key) => (typeof node === "object" && node !== null && Object.hasOwn(node, key) ? (node as Record<string, unknown>)[key] : undefined), root);
}

type FlagKind = "string" | "integer" | "number" | "boolean" | "json";

const SIMPLE_KINDS: readonly unknown[] = ["string", "integer", "number", "boolean"] satisfies FlagKind[];

/** A tool's parameter as the command reads it from a flag. */
interface Flag {
	readonly key: string;
	readonly schema: PropertySchema;
	readonly kind: FlagKind;
	/** The values a string or number flag takes, from `enum` or `const`. */
	readonly choices: readonly unknown[];
	/** Whether its schema accepts null, so that `null` passes null. */
	readonly nullable: boolean;
	/** Whether a call must give it: it is required, and has no `fill`. */
	readonly required: boolean;
	/** What a call that leaves out this required flag sends: a copy of its default, else null when its schema accepts null. */
	readonly fill?: { readonly value: unknown };
}

/** The flags of a tool's parameter schema, in its order. */
function flagsOf(schema: ObjectSchema): Flag[] {
	const required = new Set(schema.required ?? []);
	return Object.entries(schema.properties ?? {}).map(([key, property]) => {
		const nullable = acceptsNull(property, schema);
		const fill = !required.has(key) ? undefined : Object.hasOwn(property, "default") ? { value: property.default } : nullable ? { value: null } : undefined;
		return { key, schema: property, ...kindOf(property, schema), nullable, required: required.has(key) && !fill, fill };
	});
}

/**
 * The one simple type that a schema's alternatives other than null share, else `json`. A string or number has choices
 * when each alternative pins its value with `enum` or `const`, as TypeBox writes a union of literals.
 */
function kindOf(schema: PropertySchema, root: object): Pick<Flag, "kind" | "choices"> {
	const alternatives = nonNull(schema, root, new Set());
	const [kind, ...others] = new Set(alternatives.map(({ type }) => type));
	if (others.length > 0 || !SIMPLE_KINDS.includes(kind)) return { kind: "json", choices: [] };
	const pinned = alternatives.map((alternative) => (Array.isArray(alternative.enum) ? alternative.enum : Object.hasOwn(alternative, "const") ? [alternative.const] : undefined));
	const fits = (choice: unknown) => (kind === "string" ? typeof choice === "string" : kind === "integer" ? Number.isSafeInteger(choice) : Number.isFinite(choice));
	const choices = kind !== "boolean" && pinned.every(Array.isArray) ? [...new Set(pinned.flat())].filter(fits) : [];
	return { kind: kind as FlagKind, choices };
}

/** The alternatives of `schema` other than null, each of one `type` or of none. `seen` holds the `$ref`s followed. */
function nonNull(schema: unknown, root: object, seen: ReadonlySet<string>): PropertySchema[] {
	if (typeof schema !== "object" || schema === null) return [{}];
	const { type, anyOf, oneOf, allOf, $ref } = schema as PropertySchema;
	if (typeof type === "string") return type === "null" ? [] : [schema];
	if (Array.isArray(type)) return type.filter((name) => name !== "null").map((name) => ({ ...schema, type: name }));
	const branches = anyOf ?? oneOf ?? (allOf?.length === 1 ? allOf : undefined);
	if (branches) return branches.flatMap((branch) => nonNull(branch, root, seen));
	if (typeof $ref === "string") return seen.has($ref) ? [{}] : nonNull(resolveRef($ref, root), root, new Set([...seen, $ref]));
	return Object.hasOwn(schema, "const") && (schema as PropertySchema).const === null ? [] : [schema];
}

/** Each flag's value, and the text it was parsed from. */
function parseFlags(rest: readonly string[], command: string, toolName: string, flags: readonly Flag[]): { args: Record<string, unknown>; texts: Record<string, string> } | { error: string } {
	const args: Record<string, unknown> = {};
	const texts: Record<string, string> = {};
	for (let i = 0; i < rest.length; i++) {
		const token = rest[i]!;
		if (!token.startsWith("--")) return { error: `unexpected argument "${token}"; pass arguments as --key value` };
		const eq = token.indexOf("=");
		const key = token.slice(2, eq === -1 ? undefined : eq);
		const flag = flags.find((candidate) => candidate.key === key);
		if (!flag) {
			return {
				error:
					key === "json"
						? `--json goes before the tool name: ${command} --json <tool> ...`
						: `${toolName}: unknown flag --${key}. Run ${command} ${toolName} --help`,
			};
		}
		if (Object.hasOwn(args, key)) return { error: `${toolName}: --${key} given more than once` };

		const next = rest[i + 1];
		let raw: string;
		if (eq !== -1) raw = token.slice(eq + 1);
		else if (flag.kind === "boolean") raw = next === "true" || next === "false" || (flag.nullable && next === "null") ? rest[++i]! : "true";
		else if (next !== undefined) raw = rest[++i]!;
		else return { error: `${toolName}: --${key} needs a value` };

		const value = flag.nullable && raw === "null" ? { value: null } : parseValue(flag.kind, raw);
		if ("error" in value) return { error: `${toolName}: --${key} ${value.error}` };
		args[key] = value.value;
		texts[key] = raw;
	}
	return { args, texts };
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

/** Each group that has tools, or the group's tools, each with its guidelines. */
function formatList(scope: CommandScope | GroupScope): string {
	const lines =
		"groups" in scope
			? scope.groups.flatMap(({ name, tools: { length } }) => (length === 0 ? [] : [`${name}: ${count(length)}. ${scope.command} ${name} --list lists ${length === 1 ? "it" : "them"}`]))
			: scope.tools.flatMap((tool) => [toolLine(tool), ...items(tool.guidelines ?? [], "  ")]);
	return lines.join("\n");
}

function formatHelp(tool: CommandTool, command: string): string {
	const flags = flagsOf(tool.parameters as ObjectSchema).flatMap(({ key, schema: property, kind, choices, required }) => {
		const type =
			kind === "json" ? `${typeof property.type === "string" ? property.type : "value"} as JSON` : choices.length === 0 ? kind : (choiceList(choices) ?? `${kind}, one of ${JSON.stringify(choices)}`);
		const note = required ? " (required)" : Object.hasOwn(property, "default") ? ` (default ${JSON.stringify(property.default)})` : "";
		// A JSON flag's own schema is the only place a hidden tool's nested arguments show. Its label names a string `type`.
		const { description, default: _default, ...shown } = property as Record<string, unknown>;
		const nested = kind === "json" && Object.keys(shown).some((key) => key !== "type" || typeof shown.type !== "string") ? [`      ${JSON.stringify(shown)}`] : [];
		return [`  --${key} <${type}>${note}${description ? `  ${description}` : ""}`, ...nested];
	});
	return [
		tool.description.trim(),
		...items(tool.guidelines ?? []),
		"",
		`Usage: ${command} [--json] ${tool.name}${flags.length > 0 ? " [flags]" : ""}`,
		...(flags.length > 0 ? ["Flags:", ...flags] : []),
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
