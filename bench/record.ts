// One line of runs.jsonl: what `run.ts` writes and `report.ts` reads.
import type { ArmName } from "./arms.ts";
import type { TaskId } from "./tasks.ts";

export type AbortReason = "timeout" | "max-turns";

export interface Tokens {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly total: number;
}

export interface RunRecord {
	readonly id: string;
	readonly arm: ArmName;
	readonly task: TaskId;
	readonly rep: number;
	readonly model: string;
	readonly thinkingLevel: string;
	/** The grader passed and no limit aborted the run. */
	readonly success: boolean;
	readonly graderPassed: boolean;
	readonly graderTail: string;
	readonly abort: AbortReason | null;
	/** A thrown error, or the error message of the last assistant message. */
	readonly error: string | null;
	/** `session.getSessionStats()`. */
	readonly tokens: Tokens;
	readonly cost: number;
	/** Assistant messages. */
	readonly turns: number;
	/** Calls the model made, by tool name. */
	readonly toolCalls: Readonly<Record<string, number>>;
	/** Calls a tool made through `ctx.executeTool()` (Shellmode's `tool`, codemode scripts), by tool name. */
	readonly nestedCalls: Readonly<Record<string, number>>;
	readonly wallMs: number;
	readonly startedAt: string;
	/** Relative to the results dir. */
	readonly sessionFile: string | null;
	/** Relative to the results dir. Null when the work dir could not be set up. */
	readonly diffFile: string | null;
}

/** Tokens that were not cache reads: input, output and cache writes. */
export function nonCacheTokens(tokens: Tokens): number {
	return tokens.input + tokens.output + tokens.cacheWrite;
}
