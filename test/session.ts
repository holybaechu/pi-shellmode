// A real Pi session for tests: a faux model that issues one shell call per prompt, real shells, no discovered resources.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type JsonObject, type Message, type Tool, type ToolResultMessage, fauxAssistantMessage, fauxProvider, fauxToolCall, getSystemMessageText } from "@earendil-works/pi-ai";
import {
	type AgentSession,
	createAgentSession,
	createMcpExtension,
	DefaultResourceLoader,
	type ExtensionFactory,
	type ExtensionAPI,
	type ExtensionUIContext,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Shell } from "../src/command.ts";

export interface ShellResult {
	readonly id: string;
	readonly output: string;
	readonly isError: boolean;
	/** The tool declarations the request for this call carried, as the provider received them. */
	readonly declared: ReadonlyMap<string, Tool>;
	/** The text of the request's system messages, as the provider received them. */
	readonly system: string;
	/** The result's content as the next request carried it to the provider. */
	readonly sent: ToolResultMessage["content"];
}

export interface TestSession {
	readonly cwd: string;
	readonly session: AgentSession;
	/** Has the faux model issue one call of a tool, and returns that call's result. */
	call(name: string, args: JsonObject): Promise<ShellResult>;
	/** Has the faux model issue one call of the shell tool, and returns that call's result. */
	run(shell: Shell, command: string): Promise<ShellResult>;
	bash(command: string): Promise<ShellResult>;
	/** The declarations the next request carries, without calling a tool. */
	declarations(): Promise<ReadonlyMap<string, Tool>>;
	dispose(): Promise<void>;
}

export interface SessionOptions {
	readonly extensionPaths?: readonly string[];
	readonly extensionFactories?: readonly ExtensionFactory[];
	/** `createAgentSession({ tools })`, as `--tools` passes it: an allowlist, or `+name`/`-name` changes. Pi's default when left out. */
	readonly tools?: readonly string[];
	/** The `defaultTools` setting. */
	readonly defaultTools?: readonly string[];
	/** The `shellPath` setting. */
	readonly shellPath?: string;
	/** The `shellCommandPrefix` setting. */
	readonly shellCommandPrefix?: string;
}

/** Binds a UI that records each message extensions show with `notify`, as `<type>: <message>`, and each error of their handlers. */
export async function recordUI(session: AgentSession): Promise<{ notices: string[]; errors: string[] }> {
	const notices: string[] = [];
	const errors: string[] = [];
	const uiContext = { notify: (message: string, type = "info") => notices.push(`${type}: ${message}`) } as unknown as ExtensionUIContext;
	await session.bindExtensions({ uiContext, onError: ({ error }) => errors.push(error) });
	return { notices, errors };
}

/** An extension tool that echoes its arguments as JSON, so a test sees exactly what reached it. `--s fail` makes it fail. */
export function probeTool(pi: ExtensionAPI) {
	pi.registerTool({
		name: "probe",
		label: "probe",
		description: "Echo the arguments as JSON.",
		parameters: Type.Object({ n: Type.Integer(), s: Type.Optional(Type.String()), x: Type.Optional(Type.Number()) }),
		execute: async (_toolCallId, params) => {
			if (params.s === "fail") throw new Error("probe failed");
			return { content: [{ type: "text", text: JSON.stringify(params) }], details: undefined };
		},
	});
}

const MCP_SERVER = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));

/**
 * Registers test/fixtures/mcp-server.mjs as the MCP server `name`, described as "Echoes text back". It connects `delayMs`
 * after it starts.
 */
export function mcpServer(name: string, exposure: "codemode" | "deferred" | "direct", delayMs = 0) {
	return (pi: ExtensionAPI) =>
		pi.registerMcpServer(name, { command: process.execPath, args: [MCP_SERVER, String(delayMs)], exposure, description: "Echoes text back" });
}

/** Pi's MCP extension without mcp.json, so the registered servers are the only ones. Pi loads it after every other extension. */
export function mcpExtension(logPath: string) {
	return createMcpExtension({ loadConfig: () => ({ servers: [], errors: [] }), logPath });
}

export async function openSession(options: SessionOptions): Promise<TestSession> {
	const root = await mkdtemp(join(tmpdir(), "shellmode-e2e-"));
	const cwd = join(root, "work");
	const agentDir = join(root, "agent");
	await mkdir(cwd);
	await mkdir(agentDir);

	const faux = fauxProvider();
	const modelRuntime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath: null,
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
	modelRuntime.registerNativeProvider(faux.provider);
	const settingsManager = SettingsManager.inMemory({
		...(options.defaultTools && { defaultTools: [...options.defaultTools] }),
		...(options.shellPath && { shellPath: options.shellPath }),
		...(options.shellCommandPrefix && { shellCommandPrefix: options.shellCommandPrefix }),
	});
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		additionalExtensionPaths: [...(options.extensionPaths ?? [])],
		extensionFactories: [...(options.extensionFactories ?? [])],
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({
		cwd,
		agentDir,
		modelRuntime,
		model: faux.getModel(),
		settingsManager,
		sessionManager: SessionManager.inMemory(),
		resourceLoader,
		tools: options.tools && [...options.tools],
	});

	let calls = 0;
	const call = async (name: string, args: JsonObject): Promise<ShellResult> => {
		const id = `${name}-${++calls}`;
		let declared: ReadonlyMap<string, Tool> = new Map();
		let system = "";
		let sent: ToolResultMessage["content"] = [];
		faux.setResponses([
			(context) => {
				declared = declaredTools(context.messages);
				system = context.messages.flatMap((message) => (message.role === "system" ? [getSystemMessageText(message)] : [])).join("\n\n");
				return fauxAssistantMessage(fauxToolCall(name, args, { id }), { stopReason: "toolUse" });
			},
			(context) => {
				const result = context.messages.find((message) => message.role === "toolResult" && message.toolCallId === id);
				sent = result?.role === "toolResult" ? result.content : [];
				return fauxAssistantMessage("done");
			},
		]);
		await session.prompt(`run ${id}`);
		const result = session.messages.find((message) => message.role === "toolResult" && message.toolCallId === id);
		assert.ok(result && result.role === "toolResult", `no tool result for ${id}`);
		const output = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		return { id, output, isError: result.isError, declared, system, sent };
	};
	const run = (shell: Shell, command: string) => call(shell, { command });
	return {
		cwd,
		session,
		call,
		run,
		bash: (command) => run("bash", command),
		async declarations() {
			let declared: ReadonlyMap<string, Tool> = new Map();
			faux.setResponses([
				(context) => {
					declared = declaredTools(context.messages);
					return fauxAssistantMessage("done");
				},
			]);
			await session.prompt("hello");
			return declared;
		},
		async dispose() {
			// As Pi's runtime does on exit, so extensions stop what they started, such as MCP servers.
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			session.dispose();
			await rm(root, { recursive: true, force: true, maxRetries: 5 });
		},
	};
}

/** The text of the file at `path` once it exists and is not blank, such as one a background job writes. */
export async function waitForFile(path: string, timeoutMs: number): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (existsSync(path)) {
			const text = await readFile(path, "utf8");
			if (text.trim() !== "") return text;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`${path} did not appear within ${timeoutMs}ms`);
}

/** Replays the transcript's tool declarations, as the provider receives them. */
function declaredTools(messages: readonly Message[]): Map<string, Tool> {
	const tools = new Map<string, Tool>();
	for (const message of messages) {
		if (message.role !== "system") continue;
		for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
		for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool);
	}
	return tools;
}
