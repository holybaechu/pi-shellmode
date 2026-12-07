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
import { createNamespaceRegistry, type NamespaceRegistry } from "./namespaces.ts";
import { capOutput, DEFAULT_OUTPUT_CAP, type OutputCap } from "./output-cap.ts";
import { ENV, EXIT } from "./protocol.mjs";
import { bashCommands, bashExecute, type CommandInventory, foldCase, pathKey, powershellCommands, powershellExecute, type ShellCommands, type ShellTransport, takeInventory } from "./transport.ts";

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

const INVENTORY_TIMEOUT_MS = 10_000;

/** A session's namespace commands, and the names the shells already run, listed as it starts. */
interface SessionCommands {
	readonly registry: NamespaceRegistry;
	readonly inventory: Promise<CommandInventory>;
	/** The inventory, once the first run has waited for it. Names wait for it. */
	listed?: CommandInventory;
	readonly ended: AbortController;
}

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

		/**
		 * The session's commands, from its first `session_start` or `before_agent_start` with a Shellmode shell active to its
		 * `session_shutdown`. The listing asks every shell, so names hold when another shell turns on later.
		 */
		let session: SessionCommands | undefined;
		const startSession = () => {
			if (session) return session;
			const ended = new AbortController();
			const signal = AbortSignal.any([ended.signal, AbortSignal.timeout(INVENTORY_TIMEOUT_MS)]);
			const inventory = takeInventory(pi, Object.fromEntries(shells.map((shell) => [shell, SHELLS[shell].commands])), signal);
			return (session = { registry: createNamespaceRegistry(SHIMS), inventory, ended });
		};
		/** Gives new namespaces their commands, once the run has the inventory, so that no command shadows one a shell lists. */
		const name = (namespaces: readonly NamespaceName[]) => {
			if (session?.listed) session.registry.name(namespaces, session.listed.has);
		};
		const named = (): ReadonlyMap<string, string> => session?.registry.commands ?? new Map();

		pi.on("session_start", () => {
			if (activeShells().length > 0) startSession();
		});

		// Pi prepares a run's loadouts after this, so they name the namespaces from the shells' commands.
		pi.on("before_agent_start", async (_event, ctx) => {
			// A run with no Shellmode shell names no namespace, and a later run with one waits instead.
			if (session?.listed || activeShells().length === 0) return;
			const current = startSession();
			current.listed = await current.inventory;
			// The session ended or was replaced while it waited, and `ctx` with it.
			if (session !== current) return;
			const { failures } = current.listed;
			if (failures.length > 0) ctx.ui.notify(`Shellmode could not list every shell's commands (${failures.join("; ")}), so server commands avoid only their builtins and keywords.`, "warning");
		});

		// Pi's MCP extension loads after every other extension and writes its `mcp_servers` section last, so each request
		// rewrites it instead. The transcript keeps Pi's text. A server it lists gets its command here, before it connects.
		pi.on("context_with_system", (event) => {
			if (activeShells().length === 0) return undefined;
			const sections = event.messages.flatMap((message) => (message.role === "system" && typeof message.sections?.mcp_servers === "string" ? [message.sections.mcp_servers] : []));
			name(sections.flatMap(sectionServers));
			return {
				messages: event.messages.map((message) =>
					message.role === "system" && typeof message.sections?.mcp_servers === "string"
						? { ...message, sections: { ...message.sections, mcp_servers: rewriteServersSection(message.sections.mcp_servers, (namespace) => named().get(namespace)) } }
						: message,
				),
			};
		});

		pi.on("session_shutdown", async () => {
			const ended = session;
			session = undefined;
			ended?.ended.abort();
			await ended?.registry.dispose();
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
					// Pi prepares the first request's loadout after it waited for `direct` MCP servers, and prepares it again
					// whenever a tool registers, so a namespace gets its command here.
					name(callable.flatMap(({ name }) => loadout.getNamespace(name) ?? []).map(namespaceName));
					// A namespace's tools get one line together, under its command, so a large MCP server stays short.
					const tool = splitTools(loadout.callable, (name) => loadout.getNamespace(name)?.name, named());
					// Like codemode's "only": hide the tools that `tool` or a command runs, the direct tools whose work the shell
					// does, and the ones `tool` replaces once it or a command runs every tool they reach. A tool of a namespace
					// without a command, and other model-only tools, the shells among them, stay declared.
					const assigned = new Set([...tool.tools, ...tool.commands.flatMap(({ tools }) => tools.map((entry) => entry.tool))].map(({ name }) => name));
					const reached = new Set(callable.map(({ name }) => name));
					const replaced = callable.every(({ name }) => assigned.has(name) || loadout.getExposure(name) === "direct");
					const hidden = names.filter(
						(name) => hides(name) && (assigned.has(name) || (replaced && REPLACED.has(name)) || (loadout.getExposure(name) === "direct" && !reached.has(name))),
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
					const namespaces = [...named()].flatMap(([namespace, name]) => (foldedWords.has(foldCase(name)) ? [namespace] : []));
					return /\btool\b/.test(folded) ? [...words, ...namespaces] : namespaces;
				},
				async execute(toolCallId, params, signal, onUpdate, ctx) {
					// The commands this call's PATH runs: a namespace named while it runs is the next call's.
					const commands = new Map(named());
					const dir = session?.registry.dir;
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

function namespaceName(namespace: ToolNamespace): NamespaceName {
	return { namespace: namespace.name, alias: namespace.aliases?.[0] };
}

/**
 * `commandsDir` holds the namespaces' commands, ahead of everything on PATH but `tool`, so that no command shadows `tool`
 * where file names ignore case.
 */
function shellmodeEnv({ env }: BashSpawnContext, bridge: Bridge, commandsDir: string | undefined): NodeJS.ProcessEnv {
	// Git Bash converts `Path` on start.
	const key = pathKey(env);
	return {
		...env,
		[key]: [BIN_DIR, commandsDir, env[key]].filter(Boolean).join(delimiter),
		[ENV.socket]: bridge.endpoint,
		[ENV.token]: bridge.token,
		[ENV.node]: process.execPath,
		[ENV.dispatcher]: DISPATCHER,
	};
}
