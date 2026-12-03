// One Pi session for one run: only the arm's tools and extensions, no discovered resources, limits enforced.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { sep } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
	createAgentSession,
	DefaultResourceLoader,
	type ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { type Arm, loadout } from "./arms.ts";
import type { AbortReason, Tokens } from "./record.ts";
import type { Services } from "./services.ts";
import { telltale } from "./workspace.ts";

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export interface SessionLimits {
	readonly timeoutMs: number;
	readonly maxTurns: number;
}

export interface SessionInput {
	readonly arm: Arm;
	/** The run's service and catalog tools, bound to its own state. The arm sets their exposure. */
	readonly services: Pick<Services, "tools" | "extension">;
	readonly cwd: string;
	readonly prompt: string;
	readonly modelRuntime: ModelRuntime;
	readonly model: Model<Api>;
	/** Pi's default when undefined. */
	readonly thinkingLevel: ThinkingLevel | undefined;
	/** Where the session's JSONL transcript is written. */
	readonly sessionDir: string;
	readonly limits: SessionLimits;
}

export interface SessionOutcome {
	readonly thinkingLevel: string;
	readonly tokens: Tokens;
	readonly cost: number;
	readonly turns: number;
	readonly toolCalls: Record<string, number>;
	readonly nestedCalls: Record<string, number>;
	readonly abort: AbortReason | null;
	readonly error: string | null;
	readonly sessionFile: string | undefined;
}

/** How long a session may take to stop after an abort before the run gives up on it. */
const ABORT_GRACE_MS = 60_000;

export async function runSession(input: SessionInput): Promise<SessionOutcome> {
	const { arm, cwd, limits } = input;
	const { selection, active } = loadout(arm, input.services.tools);
	// An empty agent dir: no global settings, extensions, skills, prompt templates, themes or SYSTEM.md.
	const agentDir = await mkdtemp(tmpdir() + sep);
	try {
		const settingsManager = SettingsManager.inMemory();
		const resourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir,
			settingsManager,
			extensionFactories: [...arm.extensions, input.services.extension(arm.services)],
			noExtensions: true,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			noContextFiles: true,
		});
		await resourceLoader.reload();
		const { errors } = resourceLoader.getExtensions();
		if (errors.length > 0) throw new Error(`${arm.name}: extensions failed to load: ${JSON.stringify(errors)}`);

		const { session } = await createAgentSession({
			cwd,
			agentDir,
			modelRuntime: input.modelRuntime,
			model: input.model,
			thinkingLevel: input.thinkingLevel,
			settingsManager,
			sessionManager: SessionManager.create(cwd, input.sessionDir),
			resourceLoader,
			tools: selection && [...selection],
		});
		try {
			const activeNames = session.getActiveToolNames().sort().join(",");
			if (activeNames !== [...active].sort().join(",")) throw new Error(`${arm.name}: active tools are ${activeNames}`);
			// Deferred tools are inactive, so only this shows that tool_search can find them.
			const tools = session.getAllTools();
			const missing = [...active, ...input.services.tools].filter((name) => !tools.some((tool) => tool.name === name));
			if (missing.length > 0) throw new Error(`${arm.name}: tools not registered: ${missing.join(", ")}`);
			for (const { name, description, parameters, namespace } of tools) {
				const outputSchema = session.getToolDefinition(name)?.outputSchema;
				const word = telltale(JSON.stringify({ name, description, parameters, outputSchema, namespace }));
				if (word) throw new Error(`${arm.name}: the model could see "${word}" in the ${name} tool`);
			}
			if (session.model?.provider !== input.model.provider || session.model.id !== input.model.id) {
				throw new Error(`${arm.name}: session runs ${session.model?.provider}/${session.model?.id}, not the requested model`);
			}

			const toolCalls: Record<string, number> = {};
			const nestedCalls: Record<string, number> = {};
			let turns = 0;
			let abort: AbortReason | null = null;
			const stop = (reason: AbortReason) => {
				abort ??= reason;
				session.abort().catch(() => {});
			};
			const unsubscribe = session.subscribe((event) => {
				if (event.type === "tool_execution_start") {
					const counts = event.parentToolCallId === undefined ? toolCalls : nestedCalls;
					counts[event.toolName] = (counts[event.toolName] ?? 0) + 1;
				} else if (event.type === "message_end" && event.message.role === "assistant") {
					if (++turns >= limits.maxTurns && event.message.stopReason === "toolUse") stop("max-turns");
				}
			});

			let error: string | null = null;
			const timers: NodeJS.Timeout[] = [];
			try {
				await Promise.race([
					session.prompt(input.prompt),
					new Promise<never>((_, reject) => {
						timers.push(setTimeout(() => stop("timeout"), limits.timeoutMs));
						timers.push(
							setTimeout(() => reject(new Error("the session did not stop after it was aborted")), limits.timeoutMs + ABORT_GRACE_MS),
						);
					}),
				]);
			} catch (thrown) {
				error = thrown instanceof Error ? thrown.message : String(thrown);
			} finally {
				for (const timer of timers) clearTimeout(timer);
				unsubscribe();
			}

			const last = session.messages.findLast((message) => message.role === "assistant");
			if (error === null && last?.role === "assistant" && last.stopReason === "error") error = last.errorMessage ?? "model error";
			const stats = session.getSessionStats();
			return {
				thinkingLevel: session.thinkingLevel,
				tokens: stats.tokens,
				cost: stats.cost,
				turns: stats.assistantMessages,
				toolCalls,
				nestedCalls,
				abort,
				error,
				sessionFile: session.sessionFile,
			};
		} finally {
			session.dispose();
		}
	} finally {
		await rm(agentDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
	}
}
