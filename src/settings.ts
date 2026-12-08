// Shellmode's options: the factory's, over the `shellmode` key of Pi's settings.json, over the defaults.
import { DEFAULT_OUTPUT_CAP, type OutputCap } from "./output-cap.ts";

/**
 * `command` names the command that runs the other tools: `shellmode` when left out.
 * Requests declare the active shell tools and the tools named in `declare`, and leave out Pi's file tools, whose work the
 * shell does, and the tools the command calls or replaces. Every tool stays active, so the command reaches the tools it
 * calls whether hidden or declared. A name that matches no active tool does nothing.
 * `outputCap` caps the text each shell call returns to the model (src/output-cap.ts): {@link DEFAULT_OUTPUT_CAP} when
 * left out, other limits, each one left out keeping its default, or `false` for none.
 */
export interface ShellmodeOptions {
	readonly command?: string;
	readonly declare?: readonly string[];
	readonly outputCap?: Partial<OutputCap> | false;
}

export interface ShellmodeConfig {
	readonly command: string;
	readonly declare: readonly string[];
	readonly outputCap: OutputCap | false;
}

const DEFAULTS: ShellmodeConfig = { command: "shellmode", declare: [], outputCap: DEFAULT_OUTPUT_CAP };

/** One shell word that starts with a letter, as PowerShell reads `1gb-2` as a number, and a file name everywhere. */
const COMMAND_NAME = /^[A-Za-z][\w-]*$/;

/** The device names that Windows gives no file, in lower case. */
const DEVICES = new Set(["con", "prn", "aux", "nul", ..."123456789".split("").flatMap((digit) => [`com${digit}`, `lpt${digit}`])]);

export function isCommandName(name: unknown): name is string {
	return typeof name === "string" && COMMAND_NAME.test(name) && !DEVICES.has(name.toLowerCase());
}

/** Each setting under `shellmode`: what it must be, and its value when it is that, else undefined. */
const SETTINGS: { readonly [Key in keyof ShellmodeConfig]: { readonly rule: string; readonly parse: (value: unknown) => ShellmodeConfig[Key] | undefined } } = {
	command: {
		rule: "one word of letters, digits, _ and - that starts with a letter, and no Windows device name",
		parse: (value) => (isCommandName(value) ? value : undefined),
	},
	declare: {
		rule: "a list of tool names",
		parse: (value) => (Array.isArray(value) && value.every((name) => typeof name === "string") ? value : undefined),
	},
	outputCap: { rule: "false, or an object with a positive whole maxBytes, maxLines or both", parse: parseOutputCap },
};

const KEYS = Object.keys(SETTINGS) as (keyof ShellmodeConfig)[];

/**
 * Each option from `options` when it is set, else from `raw`, the `shellmode` key of Pi's settings, else its default. A
 * setting that is not what it must be counts as left out, and gets one line in `problems`.
 */
export function resolveConfig(options: ShellmodeOptions, raw: unknown): { readonly config: ShellmodeConfig; readonly problems: readonly string[] } {
	const settings = isRecord(raw) ? raw : {};
	const fromSettings: Partial<ShellmodeConfig> = {
		command: SETTINGS.command.parse(settings.command),
		declare: SETTINGS.declare.parse(settings.declare),
		outputCap: SETTINGS.outputCap.parse(settings.outputCap),
	};
	const config: ShellmodeConfig = {
		command: options.command ?? fromSettings.command ?? DEFAULTS.command,
		declare: options.declare ?? fromSettings.declare ?? DEFAULTS.declare,
		outputCap: withDefaults(options.outputCap) ?? fromSettings.outputCap ?? DEFAULTS.outputCap,
	};
	const problems = [
		...(raw === undefined || isRecord(raw) ? [] : [`Shellmode: shellmode must be an object, not ${JSON.stringify(raw)}. Shellmode ignores it.`]),
		...KEYS.filter((key) => settings[key] !== undefined && fromSettings[key] === undefined).map(
			(key) => `Shellmode: shellmode.${key} must be ${SETTINGS[key].rule}, not ${JSON.stringify(settings[key])}. Shellmode uses ${JSON.stringify(config[key])}.`,
		),
		...Object.keys(settings)
			.filter((key) => !Object.hasOwn(SETTINGS, key))
			.map((key) => `Shellmode: shellmode.${key} is no setting of Shellmode, whose settings are ${KEYS.join(", ")}. Shellmode ignores it.`),
	];
	return { config, problems };
}

/** Pi merges a project's settings into the global ones key by key, so either file can give one limit of the two. */
function parseOutputCap(value: unknown): OutputCap | false | undefined {
	if (value === false) return false;
	if (!isRecord(value)) return undefined;
	const { maxBytes = DEFAULT_OUTPUT_CAP.maxBytes, maxLines = DEFAULT_OUTPUT_CAP.maxLines, ...rest } = value;
	return isLimit(maxBytes) && isLimit(maxLines) && Object.keys(rest).length === 0 ? { maxBytes, maxLines } : undefined;
}

/** An outputCap option keeps the default of each limit it leaves out, as the setting does. */
function withDefaults(cap: Partial<OutputCap> | false | undefined): OutputCap | false | undefined {
	return cap && { maxBytes: cap.maxBytes ?? DEFAULT_OUTPUT_CAP.maxBytes, maxLines: cap.maxLines ?? DEFAULT_OUTPUT_CAP.maxLines };
}

function isLimit(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
