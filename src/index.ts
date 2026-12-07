// Shellmode: Pi's shell tools gain a `tool` command that runs other Pi tools through `ctx.executeTool()`, and a command
// per tool namespace, such as an MCP server, that runs that namespace's tools. Each shell call owns its bridge. The
// overrides are `model-only`, so no command can ever reach a shell itself.
import { delimiter, join, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type BashSpawnContext,
	createBashToolDefinition,
	createPowerShellToolDefinition,
	type ExtensionAPI,
	type ExtensionFactory,
	getPowerShellConfig,
	type ToolNamespace,
} from "@earendil-works/pi-coding-agent";
import { openBridge, type Bridge } from "./bridge.ts";
import {
	BASH_SYNTAX,
	describeShell,
	type NamespaceName,
	namespaceScope,
	parseCommand,
	PWSH_SYNTAX,
	rewriteServersSection,
	runCommand,
	sectionServers,
	type Shell,
	shellmodeTools,
	type ShellSyntax,
	splitTools,
	type ToolGroup,
	WINDOWS_POWERSHELL_SYNTAX,
} from "./command.ts";
import { createNamespaceRegistry, type ShellsAnswer } from "./namespaces.ts";
import { capOutput, DEFAULT_OUTPUT_CAP, type OutputCap } from "./output-cap.ts";
import { ENV, EXIT } from "./protocol.mjs";
import { bashCommands, bashExecute, commandsAmong, commandsAmongNow, powershellCommands, powershellExecute, type ShellCommands, type ShellTransport } from "./transport.ts";

/**
 * Holds both shims: `tool` for sh, and `tool.ps1`, which PowerShell finds before the extensionless `tool`. A namespace's
 * command is a copy of each.
 */
const BIN_DIR = fileURLToPath(new URL("../bin", import.meta.url));
const SHIMS = ["tool", "tool.ps1"].map((shim) => join(BIN_DIR, shim));
const DISPATCHER = fileURLToPath(new URL("./dispatcher.mjs", import.meta.url));

interface ShellEntry {
	/** Whether Pi provides the tool on this platform. */
	readonly available: boolean;
	/** Pi's own definition of the tool, whose name, description, schema and prompt lines the override keeps. */
	readonly definition: typeof createBashToolDefinition;
	readonly transport: ShellTransport;
	/** The syntax of the shell Pi will start. Called once per session, when the section is first written. */
	readonly resolveSyntax: () => ShellSyntax;
	readonly commands: ShellCommands;
}

const SHELLS: Record<Shell, ShellEntry> = {
	bash: { available: true, definition: createBashToolDefinition, transport: bashExecute, resolveSyntax: () => BASH_SYNTAX, commands: bashCommands },
	powershell: {
		available: process.platform === "win32",
		definition: createPowerShellToolDefinition,
		transport: powershellExecute,
		resolveSyntax: () => (windowsPowerShell() ? WINDOWS_POWERSHELL_SYNTAX : PWSH_SYNTAX),
		commands: powershellCommands,
	},
};

/** Tools that `tool` replaces: `tool --list` finds what `tool_search` loads, and `tool` calls what codemode scripts call. */
const REPLACED = new Set(["tool_search", "codemode"]);

/**
 * Requests declare the active shell tools and the tools named in `declare`, and leave out Pi's file tools, whose work the
 * shell does, and the tools `tool` calls or replaces. Every tool stays active, so `tool` reaches the tools it calls
 * whether hidden or declared. A name that matches no active tool does nothing.
 * `outputCap` caps the text each shell call returns to the model (src/output-cap.ts): {@link DEFAULT_OUTPUT_CAP} when
 * left out, other limits, or `false` for none.
 */
export interface ShellmodeOptions {
	readonly declare?: readonly string[];
	readonly outputCap?: OutputCap | false;
}

/** Overrides each shell tool Pi provides here. Which of them are active stays Pi's selection. */
export function createShellmodeExtension(options: ShellmodeOptions = {}): ExtensionFactory {
	const hides = (name: string) => !(options.declare ?? []).includes(name);
	const cap = options.outputCap ?? DEFAULT_OUTPUT_CAP;
	return (pi: ExtensionAPI) => {
		const shells = (Object.keys(SHELLS) as Shell[]).filter((shell) => SHELLS[shell].available);
		const syntaxes: Partial<Record<Shell, ShellSyntax>> = {};
		const syntaxOf = (shell: Shell) => (syntaxes[shell] ??= SHELLS[shell].resolveSyntax());
		const activeShells = () => {
			const active = pi.getActiveTools();
			return shells.filter((shell) => active.includes(shell));
		};

		let registry = createNamespaceRegistry(SHIMS);
		// A namespace's command must not shadow a command of any shell the model has when the command is named.
		const existing = async (names: readonly string[]) =>
			answerOfAll(await Promise.all(activeShells().map((shell) => commandsAmong(names, () => SHELLS[shell].commands(pi, names)))));
		const existingNow = (shells: readonly Shell[]) => (names: readonly string[]) =>
			answerOfAll(shells.map((shell) => commandsAmongNow(names, () => SHELLS[shell].commands(pi, names))));
		/** The namespaces of the tools registered now. */
		const registered = (): NamespaceName[] =>
			pi.getAllTools().flatMap(({ exposure, namespace }) => (namespace && exposure !== "hidden" ? [namespaceName(namespace)] : []));
		/** Names the commands of new namespaces. The shell descriptions list commands, so the loadout is then prepared again. */
		const settle = async (namespaces: readonly NamespaceName[]) => {
			if (activeShells().length > 0 && (await registry.settle(namespaces, existing))) pi.setActiveTools(pi.getActiveTools());
		};

		// So that the loadout a run prepares names the commands of the namespaces registered by then.
		pi.on("before_agent_start", () => settle(registered()));

		// Pi's MCP extension loads after every other extension and writes its `mcp_servers` section last, so each request
		// rewrites it instead. The transcript keeps Pi's text. A server it lists gets its command here, before it connects.
		pi.on("context_with_system", async (event) => {
			if (activeShells().length === 0) return undefined;
			const sections = event.messages.flatMap((message) => (message.role === "system" && typeof message.sections?.mcp_servers === "string" ? [message.sections.mcp_servers] : []));
			await settle([...registered(), ...sections.flatMap(sectionServers)]);
			const commandOf = (namespace: string) => registry.commands.get(namespace);
			return {
				messages: event.messages.map((message) =>
					message.role === "system" && typeof message.sections?.mcp_servers === "string"
						? { ...message, sections: { ...message.sections, mcp_servers: rewriteServersSection(message.sections.mcp_servers, commandOf) } }
						: message,
				),
			};
		});

		pi.on("session_shutdown", async () => {
			const ended = registry;
			registry = createNamespaceRegistry(SHIMS);
			await ended.dispose();
		});

		for (const shell of shells) {
			const { definition, transport } = SHELLS[shell];
			const base = definition(process.cwd());

			pi.registerTool({
				...base,
				exposure: "model-only",
				// Registering a tool activates it unless it says otherwise. Like Pi's own shells, these become active
				// only when the selection (`--tools`, `defaultTools`, `setActiveTools()`) names them.
				defaultActive: false,
				prepareLoadout: (loadout) => {
					const names = loadout.declared.map((tool) => tool.name);
					const callable = shellmodeTools(loadout.callable);
					// Pi prepares the first request's loadout after it waited for `direct` MCP servers, too late for
					// `before_agent_start`, so a namespace that registered since gets its command here.
					const namespaces = callable.flatMap(({ name }) => {
						const namespace = loadout.getNamespace(name);
						return namespace ? [namespaceName(namespace)] : [];
					});
					registry.settleNow(namespaces, existingNow(shells.filter((candidate) => names.includes(candidate))));
					// A namespace's tools get one line together, under its command, so a large MCP server stays short.
					const tool = splitTools(loadout.callable, (name) => loadout.getNamespace(name)?.name, registry.commands);
					// Like codemode's "only": hide the tools that `tool` or a command runs, the direct tools whose work the shell
					// does, and the ones `tool` replaces. A tool of a namespace without a command, and other model-only tools,
					// the shells among them, stay declared.
					const assigned = new Set([...tool.tools, ...tool.commands.flatMap(({ tools }) => tools.map((entry) => entry.tool))].map(({ name }) => name));
					const reached = new Set(callable.map(({ name }) => name));
					const hidden = names.filter(
						(name) => hides(name) && (assigned.has(name) || REPLACED.has(name) || (loadout.getExposure(name) === "direct" && !reached.has(name))),
					);
					const declared = names.filter((name) => !hidden.includes(name));
					const guidelines = new Map(tool.tools.map(({ name }) => [name, loadout.getPromptGuidelines(name)]));
					const groups = tool.commands.flatMap(({ command, tools }): ToolGroup[] =>
						tools[0] ? [{ name: command, description: loadout.getNamespace(tools[0].tool.name)?.description, count: tools.length }] : [],
					);
					return {
						descriptions: { [shell]: describeShell(syntaxOf(shell), base.description, tool.tools, declared, guidelines, groups) },
						hiddenDeclarations: hidden,
					};
				},
				// Like codemode: every tool for `tool --list`, else the words of the command, so that extensions that
				// register tools late, such as MCP servers still connecting, finish the ones a call names first. A namespace's
				// command reaches its namespace, under Pi's name for it. A command that names neither `tool` nor a namespace's
				// command reaches nothing, so ordinary shell work never waits for them.
				reachesTools: ({ command }) => {
					if (typeof command !== "string") return [];
					const folded = foldCase(command);
					if (/\btool\s+--list\b/.test(folded)) return "all";
					const words = new Set(command.match(/[\w-]+/g));
					const foldedWords = new Set(folded.match(/[\w-]+/g));
					const namespaces = [...registry.commands].flatMap(([namespace, name]) => (foldedWords.has(foldCase(name)) ? [namespace] : []));
					return /\btool\b/.test(folded) ? [...words, ...namespaces] : namespaces;
				},
				async execute(toolCallId, params, signal, onUpdate, ctx) {
					// Names any namespace that registered since the request, so `tool --list` lists its command.
					await settle(registered());
					// The commands this call's PATH runs: a namespace named while it runs is the next call's.
					const commands = new Map(registry.commands);
					const { dir } = registry;
					const bridge = await openBridge(({ command, argv, stdin }, bridgeSignal) => {
						const nestedSignal = signal ? AbortSignal.any([signal, bridgeSignal]) : bridgeSignal;
						const infos = new Map(pi.getAllTools().map((info) => [info.name, info]));
						const tool = splitTools(ctx.tools, (name) => infos.get(name)?.namespace?.name, commands);
						const namespaced = tool.commands.find((candidate) => foldCase(candidate.command) === foldCase(command));
						// The model sees no namespace's tool declared, so its guidelines show in `<command> <tool> --help`.
						const scope = foldCase(command) === "tool" ? tool : namespaced && namespaceScope(namespaced, (name) => infos.get(name)?.promptGuidelines ?? []);
						if (!scope) return Promise.resolve({ exitCode: EXIT.usage, stdout: "", stderr: `${command}: not a command of this shell call\n` });
						const call = (name: string, args: Record<string, unknown>) => ctx.executeTool(name, args, { signal: nestedSignal });
						return runCommand(parseCommand(argv, stdin, scope), scope, call, syntaxOf(shell));
					});
					try {
						const execute = transport(pi, (spawn) => ({ ...spawn, env: shellmodeEnv(spawn, bridge, dir) }));
						const run = () => execute(toolCallId, params, signal, onUpdate, ctx);
						return await (cap ? capOutput(run, cap, shell) : run());
					} finally {
						await bridge.close();
					}
				},
			});
		}
	};
}

export default createShellmodeExtension();

/** Whether Pi's powershell tool starts Windows PowerShell 5.1 rather than PowerShell 7. */
function windowsPowerShell(): boolean {
	try {
		return win32.basename(getPowerShellConfig().shell).toLowerCase() === "powershell.exe";
	} catch {
		// No PowerShell at all: the tool fails on its own, and the section's syntax does not matter.
		return false;
	}
}

/** A command's name as the shells match it: Windows and macOS find a command whatever the case it is typed in. */
function foldCase(name: string): string {
	return process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name;
}

function namespaceName(namespace: ToolNamespace): NamespaceName {
	return { namespace: namespace.name, alias: namespace.aliases?.[0] };
}

/** The shells' answers, merged: undefined when one of them could not tell. */
function answerOfAll(answers: readonly ShellsAnswer[]): ShellsAnswer {
	const known = answers.filter((answer) => answer !== undefined);
	return known.length === answers.length ? known.flat() : undefined;
}

/**
 * `commandsDir` holds the namespaces' commands, ahead of everything on PATH but `tool`, so that no command shadows `tool`
 * where file names ignore case.
 */
function shellmodeEnv({ env }: BashSpawnContext, bridge: Bridge, commandsDir: string | undefined): NodeJS.ProcessEnv {
	// Windows env keys are case-insensitive and usually spell it `Path`. Git Bash converts it on start.
	const pathKey = (process.platform === "win32" && Object.keys(env).find((key) => key.toLowerCase() === "path")) || "PATH";
	return {
		...env,
		[pathKey]: [BIN_DIR, commandsDir, env[pathKey]].filter(Boolean).join(delimiter),
		[ENV.socket]: bridge.endpoint,
		[ENV.token]: bridge.token,
		[ENV.node]: process.execPath,
		[ENV.dispatcher]: DISPATCHER,
	};
}
