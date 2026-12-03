// A real Pi session for tests: a faux model that issues one shell call per prompt, real shells, no discovered resources.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Message, type Tool, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import {
	type AgentSession,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionFactory,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { Shell } from "../src/command.ts";

export interface ShellResult {
	readonly id: string;
	readonly output: string;
	readonly isError: boolean;
	/** The tool declarations the request for this call carried, as the provider received them. */
	readonly declared: ReadonlyMap<string, Tool>;
}

export interface TestSession {
	readonly cwd: string;
	readonly session: AgentSession;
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
	/** Pi's working directory is a link to the real one: a junction on Windows, a symlink elsewhere. */
	readonly linkedCwd?: boolean;
}

export async function openSession(options: SessionOptions): Promise<TestSession> {
	const root = await mkdtemp(join(tmpdir(), "shellmode-e2e-"));
	const work = join(root, "work");
	const cwd = options.linkedCwd ? join(root, "link") : work;
	const agentDir = join(root, "agent");
	await mkdir(work);
	if (options.linkedCwd) await symlink(work, cwd, "junction");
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
	const run = async (shell: Shell, command: string): Promise<ShellResult> => {
		const id = `${shell}-${++calls}`;
		let declared: ReadonlyMap<string, Tool> = new Map();
		faux.setResponses([
			(context) => {
				declared = declaredTools(context.messages);
				return fauxAssistantMessage(fauxToolCall(shell, { command }, { id }), { stopReason: "toolUse" });
			},
			fauxAssistantMessage("done"),
		]);
		await session.prompt(`run ${id}`);
		const result = session.messages.find((message) => message.role === "toolResult" && message.toolCallId === id);
		assert.ok(result && result.role === "toolResult", `no tool result for ${id}`);
		const output = result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		return { id, output, isError: result.isError, declared };
	};
	return {
		cwd,
		session,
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
			session.dispose();
			await rm(root, { recursive: true, force: true, maxRetries: 5 });
		},
	};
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
