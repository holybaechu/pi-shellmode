// The arms: one model, one prompt, different tool setups. They differ in the active tool allowlist
// (`createAgentSession({ tools })`), in which extensions are loaded, and in how the project's services reach the
// model. Every arm carries the services (CI and issue tracker, `services.ts`, plus the catalog's other integrations
// with `--catalog full`), the way a configured agent always has its integrations.
import {
	createBashToolDefinition,
	createCodemodeExtension,
	createToolSearchExtension,
	type ExtensionAPI,
	type ExtensionFactory,
	type ToolExposure,
} from "@earendil-works/pi-coding-agent";
import { createShellmodeExtension } from "../src/index.ts";
import { capContent, DEFAULT_OUTPUT_CAP } from "../src/output-cap.ts";
import { bashExecute } from "../src/transport.ts";
import { spillLongResults } from "./spill.ts";

/**
 * Stock bash with the same Windows command transport Shellmode uses (a script file instead of `-c`), so every arm
 * runs shell commands the same way and Git Bash's backslash and length bugs favour no arm. A no-op elsewhere.
 */
function scriptFileBash(pi: ExtensionAPI) {
	pi.registerTool({ ...createBashToolDefinition(process.cwd()), execute: bashExecute(pi) });
}

/**
 * Codemode with Shellmode's output cap: a script's output over 10 KiB or 256 lines reaches the model cut the way a
 * Shellmode call's is, with the same marker. A nested call's result goes to the script that made it, so it stays whole.
 */
function capCodemodeOutput(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		if (event.toolName !== "codemode" || event.parentToolCallId !== undefined) return undefined;
		// Codemode saves the full output when its own 40,000-character limit cuts it. The marker then points there.
		const details = event.details as { fullOutputPath?: unknown } | undefined;
		const saved = typeof details?.fullOutputPath === "string" ? details.fullOutputPath : undefined;
		// Codemode's own result has no structured content to keep.
		return { content: await capContent(event.content, DEFAULT_OUTPUT_CAP, "codemode", saved) };
	});
}

export const ARM_NAMES = [
	"default",
	"bash-edit",
	"bash",
	"shellmode-tool-edit",
	"codemode-on",
	"codemode-only",
	"codemode-only-cap",
	"tool-search",
	"spill",
	"search-spill",
	"shellmode",
	"shellmode-edit-declared",
	"shellmode-powershell",
] as const;
export type ArmName = (typeof ARM_NAMES)[number];

/** How the service and catalog tools reach the model: active from the start, or loaded by `tool_search`. */
export type ServiceExposure = Extract<ToolExposure, "direct" | "deferred">;

export interface Arm {
	readonly name: ArmName;
	/** The arm's own tools, active from the start. The service tools come on top, see {@link loadout}. */
	readonly tools: readonly string[];
	readonly extensions: readonly ExtensionFactory[];
	/** The exposure of every service and catalog tool. */
	readonly services: ServiceExposure;
	/** The tools whose declarations reach the model, when an "only" mode hides the ones bash or codemode call. Otherwise every active tool. */
	readonly declared: readonly string[] | undefined;
	/** Whether the shell's description carries the Shellmode section. */
	readonly shellmode: boolean;
	/** Why the arm cannot run on this platform, if it cannot. */
	readonly unavailable?: string;
}

/** An arm's tools when a session starts. */
export interface Loadout {
	/** `createAgentSession({ tools })`. */
	readonly selection: readonly string[] | undefined;
	/** The active tools. An inactive direct tool is neither declared to the model nor callable through `tool` or codemode. */
	readonly active: readonly string[];
	/** The tools whose declarations reach the model on the first request. */
	readonly declared: readonly string[];
}

/** Pi's default tools, which a session without a `defaultTools` setting starts with. */
const STOCK = ["read", "bash", "edit", "write"];

/**
 * The arm's loadout in a run whose services register `services`. A direct arm selects its active tools with an
 * allowlist. An allowlist drops the registered tools it does not name and activates the ones it names, deferred tools
 * included, so a deferred arm instead adds its own tools to Pi's defaults and removes the rest, as Pi's
 * `"defaultTools": ["+tool_search"]` does.
 */
export function loadout(arm: Arm, services: readonly string[]): Loadout {
	if (arm.services === "deferred") {
		const added = arm.tools.filter((name) => !STOCK.includes(name)).map((name) => `+${name}`);
		const removed = STOCK.filter((name) => !arm.tools.includes(name)).map((name) => `-${name}`);
		const modifiers = [...added, ...removed];
		return { selection: modifiers.length > 0 ? modifiers : undefined, active: [...arm.tools], declared: arm.declared ?? arm.tools };
	}
	const active = [...arm.tools, ...services];
	return { selection: active, active, declared: arm.declared ?? active };
}

const SEARCH = [...STOCK, "tool_search"];
/** Pi's default tools without read, which the shell's cat covers. */
const FILES = ["bash", "edit", "write"];

function arm(
	name: ArmName,
	tools: readonly string[],
	extensions: readonly ExtensionFactory[],
	options: { services?: ServiceExposure; declared?: readonly string[]; shellmode?: boolean; unavailable?: string } = {},
): Arm {
	return {
		name,
		tools,
		extensions,
		services: options.services ?? "direct",
		declared: options.declared,
		shellmode: options.shellmode ?? false,
		unavailable: options.unavailable,
	};
}

export const ARMS: Record<ArmName, Arm> = {
	default: arm("default", STOCK, [scriptFileBash]),
	"bash-edit": arm("bash-edit", ["bash", "edit"], [scriptFileBash]),
	bash: arm("bash", ["bash"], [scriptFileBash]),
	"shellmode-tool-edit": arm("shellmode-tool-edit", ["bash", "edit"], [createShellmodeExtension()], { declared: ["bash"], shellmode: true }),
	"codemode-on": arm("codemode-on", [...STOCK, "codemode"], [scriptFileBash, createCodemodeExtension({ mode: "on" })]),
	"codemode-only": arm("codemode-only", [...STOCK, "codemode"], [scriptFileBash, createCodemodeExtension({ mode: "only" })], { declared: ["codemode"] }),
	"codemode-only-cap": arm("codemode-only-cap", [...STOCK, "codemode"], [scriptFileBash, createCodemodeExtension({ mode: "only" }), capCodemodeOutput], {
		declared: ["codemode"],
	}),
	"tool-search": arm("tool-search", SEARCH, [scriptFileBash, createToolSearchExtension()], { services: "deferred" }),
	spill: arm("spill", STOCK, [scriptFileBash, spillLongResults]),
	"search-spill": arm("search-spill", SEARCH, [scriptFileBash, createToolSearchExtension(), spillLongResults], { services: "deferred" }),
	shellmode: arm("shellmode", FILES, [createShellmodeExtension()], { declared: ["bash"], shellmode: true }),
	"shellmode-edit-declared": arm("shellmode-edit-declared", FILES, [createShellmodeExtension({ declare: ["edit", "write"] })], {
		declared: FILES,
		shellmode: true,
	}),
	"shellmode-powershell": arm("shellmode-powershell", ["powershell", "edit", "write"], [createShellmodeExtension()], {
		declared: ["powershell"],
		shellmode: true,
		unavailable: process.platform === "win32" ? undefined : "Pi's powershell tool runs on Windows only",
	}),
};

/** The named arms, or by default every arm this platform can run. */
export function parseArmNames(value: string | undefined): ArmName[] {
	if (value === undefined) return ARM_NAMES.filter((name) => ARMS[name].unavailable === undefined);
	return value.split(",").map((name) => {
		const found = ARM_NAMES.find((candidate) => candidate === name.trim());
		if (!found) throw new Error(`unknown arm "${name}". Arms: ${ARM_NAMES.join(", ")}`);
		const { unavailable } = ARMS[found];
		if (unavailable) throw new Error(`arm "${found}" cannot run here: ${unavailable}`);
		return found;
	});
}
