// Shellmode: Pi's shell tools gain a `tool` command that runs other Pi tools through `ctx.executeTool()`.
// Each shell call owns its bridge. The overrides are `model-only`, so `tool` can never reach a shell itself.
import { realpathSync } from "node:fs";
import { delimiter, relative, win32 } from "node:path";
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
	parseCommand,
	PWSH_SYNTAX,
	rebaseFilePath,
	rewriteServersSection,
	runCommand,
	type Shell,
	shellmodeTools,
	type ShellSyntax,
	type ToolGroup,
	type ToolSpec,
	WINDOWS_POWERSHELL_SYNTAX,
} from "./command.ts";
import { capOutput, DEFAULT_OUTPUT_CAP, type OutputCap } from "./output-cap.ts";
import { ENV } from "./protocol.mjs";
import { bashExecute, powershellExecute, type ShellTransport } from "./transport.ts";

/** Holds both shims: `tool` for sh, and `tool.ps1`, which PowerShell finds before the extensionless `tool`. */
const BIN_DIR = fileURLToPath(new URL("../bin", import.meta.url));
const DISPATCHER = fileURLToPath(new URL("./dispatcher.mjs", import.meta.url));

interface ShellEntry {
	/** Whether Pi provides the tool on this platform. */
	readonly available: boolean;
	/** Pi's own definition of the tool, whose name, description, schema and prompt lines the override keeps. */
	readonly definition: typeof createBashToolDefinition;
	readonly transport: ShellTransport;
	/** The syntax of the shell Pi will start. Called once per session, when the section is first written. */
	readonly resolveSyntax: () => ShellSyntax;
}

const SHELLS: Record<Shell, ShellEntry> = {
	bash: { available: true, definition: createBashToolDefinition, transport: bashExecute, resolveSyntax: () => BASH_SYNTAX },
	powershell: {
		available: process.platform === "win32",
		definition: createPowerShellToolDefinition,
		transport: powershellExecute,
		resolveSyntax: () => (windowsPowerShell() ? WINDOWS_POWERSHELL_SYNTAX : PWSH_SYNTAX),
	},
};

/** Tools that `tool` replaces: `tool --list` finds what `tool_search` loads, and `tool` calls what codemode scripts call. */
const REPLACED = new Set(["tool_search", "codemode"]);

/**
 * Requests declare the active shell tools and the tools named in `declare`, and leave out the ones `tool` calls or
 * replaces. Every tool stays active, so `tool` reaches hidden and declared tools alike. A name that matches no active
 * tool does nothing.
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

		// Pi's MCP extension loads after every other extension and writes its `mcp_servers` section last, so each request
		// rewrites it instead. The transcript keeps Pi's text.
		pi.on("context_with_system", (event) => {
			const active = pi.getActiveTools();
			if (!shells.some((name) => active.includes(name))) return undefined;
			return {
				messages: event.messages.map((message) =>
					message.role === "system" && typeof message.sections?.mcp_servers === "string"
						? { ...message, sections: { ...message.sections, mcp_servers: rewriteServersSection(message.sections.mcp_servers) } }
						: message,
				),
			};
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
					// Like codemode's "only": hide the direct tools, whose work `tool` or the shell does, the other tools `tool`
					// calls, such as deferred ones tool_search loaded, and the ones `tool` replaces. Other model-only tools, the
					// shells among them, stay declared.
					const reached = new Set(shellmodeTools(loadout.callable).map((tool) => tool.name));
					const names = loadout.declared.map((tool) => tool.name);
					const hidden = names.filter(
						(name) => hides(name) && (loadout.getExposure(name) === "direct" || reached.has(name) || REPLACED.has(name)),
					);
					const declared = names.filter((name) => !hidden.includes(name));
					// A namespace's deferred tools get one line together, so a large MCP server stays short.
					const grouped = loadout.callable.filter((tool) => loadout.getExposure(tool.name) === "deferred" && loadout.getNamespace(tool.name));
					const listed = loadout.callable.filter((tool) => !grouped.includes(tool));
					const guidelines = new Map(listed.map((tool) => [tool.name, loadout.getPromptGuidelines(tool.name)]));
					const groups = namespaceGroups(shellmodeTools(grouped), loadout.getNamespace);
					return {
						descriptions: { [shell]: describeShell(syntaxOf(shell), base.description, listed, declared, guidelines, groups) },
						hiddenDeclarations: hidden,
					};
				},
				// Like codemode: every tool for `tool --list`, else the words of the command, so that extensions that
				// register tools late, such as MCP servers still connecting, finish the ones a call names first. A command
				// that never mentions `tool` reaches nothing, so ordinary shell work never waits for them.
				reachesTools: ({ command }) => {
					if (typeof command !== "string" || !/\btool\b/.test(command)) return [];
					return /\btool\s+--list\b/.test(command) ? "all" : (command.match(/\w+/g) ?? []);
				},
				async execute(toolCallId, params, signal, onUpdate, ctx) {
					const piDir = realDir(ctx.cwd);
					const bridge = await openBridge(({ argv, stdin, cwd }, bridgeSignal) => {
						const nestedSignal = signal ? AbortSignal.any([signal, bridgeSignal]) : bridgeSignal;
						// Real paths decide whether the shell moved. Its own spelling stays the base, because PowerShell
						// resolves `..` from a junction's or symlink's path, not from its target.
						const movedTo = cwd !== undefined && relative(piDir, realDir(cwd)) !== "" ? cwd : undefined;
						const call = (name: string, args: Record<string, unknown>) =>
							ctx.executeTool(name, rebaseFilePath(name, args, movedTo, [ctx.cwd, piDir]), { signal: nestedSignal });
						return runCommand(parseCommand(argv, stdin, ctx.tools), ctx.tools, call, syntaxOf(shell));
					});
					try {
						const execute = transport(pi, (spawn) => ({ ...spawn, env: shellmodeEnv(spawn, bridge) }));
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

/** One group per namespace of `tools`, in the order the namespaces first appear. */
function namespaceGroups(tools: readonly ToolSpec[], namespaceOf: (name: string) => ToolNamespace | undefined): ToolGroup[] {
	const groups = new Map<string, ToolGroup>();
	for (const tool of tools) {
		const namespace = namespaceOf(tool.name);
		if (!namespace) continue;
		const count = (groups.get(namespace.name)?.count ?? 0) + 1;
		groups.set(namespace.name, { name: namespace.name, description: namespace.description, count });
	}
	return [...groups.values()];
}

/** Whether Pi's powershell tool starts Windows PowerShell 5.1 rather than PowerShell 7. */
function windowsPowerShell(): boolean {
	try {
		return win32.basename(getPowerShellConfig().shell).toLowerCase() === "powershell.exe";
	} catch {
		// No PowerShell at all: the tool fails on its own, and the section's syntax does not matter.
		return false;
	}
}

/**
 * A directory's real path, so the shell's directory compares equal to Pi's when they differ only in spelling: PowerShell
 * hands its children the long form of an 8.3 name such as `C:\PROGRA~1`, and on Linux and macOS a child's
 * `process.cwd()` has its symlinks resolved.
 */
function realDir(dir: string): string {
	try {
		return realpathSync.native(dir);
	} catch {
		return dir;
	}
}

function shellmodeEnv({ env }: BashSpawnContext, bridge: Bridge): NodeJS.ProcessEnv {
	// Windows env keys are case-insensitive and usually spell it `Path`. Git Bash converts it on start.
	const pathKey = (process.platform === "win32" && Object.keys(env).find((key) => key.toLowerCase() === "path")) || "PATH";
	return {
		...env,
		[pathKey]: [BIN_DIR, env[pathKey]].filter(Boolean).join(delimiter),
		[ENV.socket]: bridge.endpoint,
		[ENV.token]: bridge.token,
		[ENV.node]: process.execPath,
		[ENV.dispatcher]: DISPATCHER,
	};
}
