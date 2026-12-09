// Shellmode: Pi's shell tools gain one command, `shellmode` unless the `command` option names another, that runs
// other Pi tools through `ctx.executeTool()`: `shellmode tools <tool>` for a tool of no namespace, and
// `shellmode <group> <tool>` for a tool namespace, such as an MCP server. Each shell call owns its bridge. The overrides
// are `model-only`, so no command can ever reach a shell itself.
import { rm } from "node:fs/promises";
import { delimiter, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type BashSpawnContext,
	createBashToolDefinition,
	createPowerShellToolDefinition,
	DEFAULT_MAX_BYTES,
	type ExtensionAPI,
	type ExtensionFactory,
	getPowerShellConfig,
	type ToolNamespace,
	truncateTail,
} from "@earendil-works/pi-coding-agent";
import { openBridge, type Bridge } from "./bridge.ts";
import {
	BASH_SYNTAX,
	describeShell,
	groupNames,
	type NamespaceName,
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
import { attachments } from "./images.ts";
import { capOutput } from "./output-cap.ts";
import { ENV } from "./protocol.mjs";
import { type Printed, showViews } from "./render.ts";
import { isCommandName, resolveConfig, type ShellmodeOptions } from "./settings.ts";
import { writeShims } from "./shims.ts";
import { bashExecute, findProgram, pathKey, powershellExecute, type ShellResult, type ShellTransport } from "./transport.ts";

export type { OutputCap } from "./output-cap.ts";
export type { ShellmodeOptions } from "./settings.ts";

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

/** Tools that the command replaces: `shellmode --list` finds what `tool_search` loads, and `shellmode` calls what codemode scripts call. */
const REPLACED = new Set(["tool_search", "codemode"]);

/**
 * Overrides each shell tool Pi provides here. Which of them are active stays Pi's selection. Each of `options` that is set
 * wins over the same key of the `shellmode` setting in Pi's settings.json.
 */
export function createShellmodeExtension(options: ShellmodeOptions = {}): ExtensionFactory {
	if (options.command !== undefined && !isCommandName(options.command)) {
		throw new Error(`Shellmode: command must be one word of letters, digits, _ and - that starts with a letter, and no Windows device name, got ${JSON.stringify(options.command)}`);
	}
	return (pi: ExtensionAPI) => {
		/**
		 * The options and the setting, read on first use, as Pi binds `getSettings()` after this factory runs. Pi runs the
		 * factory again for each session and on `/reload`, so each session reads its own settings.
		 */
		let resolved: ReturnType<typeof resolveConfig> | undefined;
		const resolve = () => (resolved ??= resolveConfig(options, (pi.getSettings() as { shellmode?: unknown }).shellmode));
		const shells = (Object.keys(SHELLS) as Shell[]).filter((shell) => SHELLS[shell].available);
		const syntaxes: Partial<Record<Shell, ShellSyntax>> = {};
		const syntaxOf = (shell: Shell) => (syntaxes[shell] ??= SHELLS[shell].resolveSyntax());
		const activeShells = () => {
			const active = pi.getActiveTools();
			return shells.filter((shell) => active.includes(shell));
		};

		/**
		 * Each namespace's group for the session, undefined for none, so that all of Shellmode agrees on it. A namespace
		 * keeps the first name it gets, and a later one never takes it.
		 */
		const groups = new Map<string, string | undefined>();
		/** Names the namespaces of `tools` and the `servers` listed that have none yet, and returns every group by namespace. */
		const nameGroups = (tools: readonly { readonly namespace?: ToolNamespace }[], servers: readonly NamespaceName[] = []) => {
			const fresh = [...tools.flatMap(({ namespace }) => (namespace ? [namespaceName(namespace)] : [])), ...servers].filter(({ namespace }) => !groups.has(namespace));
			const named = groupNames(fresh, new Set([...groups.values()].filter((name) => name !== undefined)));
			for (const { namespace } of fresh) groups.set(namespace, named.get(namespace));
			return new Map([...groups].filter((entry): entry is [string, string] => entry[1] !== undefined));
		};
		/** The directory that holds the command's shims, from the session's first shell call to its end. */
		let shimDir: string | undefined;

		// Pi's MCP extension loads after every other extension and writes its `mcp_servers` section last, so each request
		// rewrites it instead. The transcript keeps Pi's text. A server it lists has its group here, before it connects.
		pi.on("context_with_system", (event) => {
			if (activeShells().length === 0) return undefined;
			const { command } = resolve().config;
			const sections = event.messages.flatMap((message) => (message.role === "system" && typeof message.sections?.mcp_servers === "string" ? [message.sections.mcp_servers] : []));
			const named = nameGroups(pi.getAllTools(), sections.flatMap(sectionServers));
			return {
				messages: event.messages.map((message) =>
					message.role === "system" && typeof message.sections?.mcp_servers === "string"
						? { ...message, sections: { ...message.sections, mcp_servers: rewriteServersSection(message.sections.mcp_servers, command, (namespace) => named.get(namespace)) } }
						: message,
				),
			};
		});

		pi.on("session_start", (_event, ctx) => {
			const { config: { command }, problems } = resolve();
			for (const problem of problems) ctx.ui.notify(problem, "warning");
			const active = activeShells();
			const program = active.length > 0 ? findProgram(command, active) : undefined;
			if (program) ctx.ui.notify(`Shellmode: in Pi's shells, ${command} runs Pi tools and hides ${program}. To reach it there, set Shellmode's command option to another name.`, "warning");
		});

		pi.on("session_shutdown", async () => {
			const dir = shimDir;
			shimDir = undefined;
			groups.clear();
			if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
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
					const { command, declare } = resolve().config;
					const names = loadout.declared.map((tool) => tool.name);
					const callable = shellmodeTools(loadout.callable);
					const registered = loadout.registered.map(({ name }) => ({ namespace: loadout.getNamespace(name) }));
					const scope = splitTools(command, loadout.callable, (name) => loadout.getNamespace(name)?.name, nameGroups(registered), (name) => loadout.getPromptGuidelines(name));
					// `tools` lists its tools, and a namespace's tools get one line together, so a large MCP server stays short.
					const own = scope.groups.find(({ namespace }) => namespace === undefined)?.tools ?? [];
					const namespaced = scope.groups.filter(({ namespace }) => namespace !== undefined);
					// Like codemode's "only": hide the tools that the command runs, the direct tools whose work the shell
					// does, and the ones the command replaces once it runs every tool they reach. A tool of a namespace
					// without a group, and other model-only tools, the shells among them, stay declared.
					const assigned = new Set(scope.groups.flatMap(({ tools }) => tools).map((tool) => tool.piName ?? tool.name));
					const reached = new Set(callable.map(({ name }) => name));
					const replaced = callable.every(({ name }) => assigned.has(name) || loadout.getExposure(name) === "direct");
					const hidden = names.filter(
						(name) => !declare.includes(name) && (assigned.has(name) || (replaced && REPLACED.has(name)) || (loadout.getExposure(name) === "direct" && !reached.has(name))),
					);
					const declared = names.filter((name) => !hidden.includes(name));
					const groups = namespaced.flatMap(({ name, tools }): ToolGroup[] =>
						tools[0] ? [{ name, description: loadout.getNamespace(tools[0].piName ?? tools[0].name)?.description, count: tools.length }] : [],
					);
					return {
						descriptions: { [shell]: describeShell(syntaxOf(shell), command, base.description, own, declared, groups) },
						hiddenDeclarations: hidden,
					};
				},
				// Like codemode: every tool for `shellmode --list`, else the words of the command and the namespaces of the
				// groups they name, so that extensions that register tools late, such as MCP servers still connecting,
				// finish the ones a call names first. A command that never names `shellmode` reaches nothing, so ordinary shell
				// work never waits for them.
				reachesTools: ({ command: text }) => {
					if (typeof text !== "string") return [];
					const { command } = resolve().config;
					const words: string[] = text.match(/[\w-]+/g) ?? [];
					const calls = words.flatMap((word, index) => (foldCase(word) === foldCase(command) ? [index] : []));
					if (calls.length === 0) return [];
					if (calls.some((index) => words[index + 1] === "--list")) return "all";
					const named = [...nameGroups(pi.getAllTools())].flatMap(([namespace, name]) => (words.includes(name) ? [namespace] : []));
					return [...new Set([...words, ...named])];
				},
				async execute(toolCallId, params, signal, onUpdate, ctx) {
					const { command, outputCap } = resolve().config;
					const dir = (shimDir ??= writeShims(command));
					const images = attachments();
					const printed: Printed[] = [];
					const bridge = await openBridge(({ argv }, bridgeSignal) => {
						const nestedSignal = signal ? AbortSignal.any([signal, bridgeSignal]) : bridgeSignal;
						const infos = new Map(pi.getAllTools().map((info) => [info.name, info]));
						// The model sees no hidden tool declared, so its guidelines show in `shellmode <group> --list` and `shellmode <group> <tool> --help`.
						const scope = splitTools(command, ctx.tools, (name) => infos.get(name)?.namespace?.name, nameGroups([...infos.values()]), (name) => infos.get(name)?.promptGuidelines ?? []);
						const call = (name: string, args: Record<string, unknown>) => ctx.executeTool(name, args, { signal: nestedSignal });
						return runCommand(parseCommand(argv, scope), call, images.attach, (call) => {
							// Pi's shell keeps at most its last 2,000 lines and 50 KB, so a longer text never shows whole.
							if (call.raw.length <= DEFAULT_MAX_BYTES && !truncateTail(call.raw).truncated) printed.push(call);
						});
					});
					try {
						const execute = transport(pi, (spawn) => ({ ...spawn, env: shellmodeEnv(spawn, bridge, dir) }));
						// The images end with the shell, before the cap writes its file. The model reads each call's view
						// before the cap counts its text.
						const run = () => withViews(execute(toolCallId, params, signal, onUpdate, ctx).finally(images.close), printed);
						const result = await (outputCap ? capOutput(run, outputCap, shell) : run());
						return { ...result, content: [...result.content, ...images.close()] };
					} catch (error) {
						// A shell that exits with an error still returns the images it attached, after its text, as Pi
						// returns a thrown error's message.
						const attached = images.close();
						if (attached.length === 0 || !(error instanceof Error)) throw error;
						return { content: [{ type: "text", text: error.message }, ...attached], details: undefined, isError: true };
					} finally {
						await bridge.close();
					}
				},
			});
		}
	};
}

export default createShellmodeExtension();

/**
 * The shell call's result with each nested call's view in place of what it printed, in each text and in a thrown error's
 * message. A pipe, a file or a capture changes what the call printed, so the text no longer holds it and stays.
 */
async function withViews(running: Promise<ShellResult>, printed: readonly Printed[]): Promise<ShellResult> {
	let result: ShellResult;
	try {
		result = await running;
	} catch (error) {
		if (!(error instanceof Error)) throw error;
		const message = showViews(error.message, printed);
		throw message === error.message ? error : new Error(message, { cause: error });
	}
	return { ...result, content: result.content.map((part) => (part.type === "text" ? { ...part, text: showViews(part.text, printed) } : part)) };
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

function namespaceName(namespace: ToolNamespace): NamespaceName {
	return { namespace: namespace.name, alias: namespace.aliases?.[0] };
}

/** A command's name as the shells match it: Windows and macOS find a command whatever the case it is typed in. */
function foldCase(name: string): string {
	return process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name;
}

/** `shimDir` holds the command's shims, first on PATH. */
function shellmodeEnv({ env }: BashSpawnContext, bridge: Bridge, shimDir: string): NodeJS.ProcessEnv {
	// Git Bash converts `Path` on start.
	const key = pathKey(env);
	return {
		...env,
		[key]: [shimDir, env[key]].filter(Boolean).join(delimiter),
		[ENV.socket]: bridge.endpoint,
		[ENV.token]: bridge.token,
		[ENV.node]: process.execPath,
		[ENV.dispatcher]: DISPATCHER,
	};
}
