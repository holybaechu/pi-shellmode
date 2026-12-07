// How each shell override hands its command to the shell. Pi hands bash its command as a `-c` argument. On Windows,
// Git Bash halves every run of backslashes in that argument and silently cuts it near 8K characters, which corrupts
// heredocs and `tool <name> -` JSON. So on Windows the command goes to a script file and bash sources it.
// Also which names each shell already runs as commands, so that a namespace's command never shadows one.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, extname, join } from "node:path";
import {
	type BashSpawnContext,
	createBashToolDefinition,
	createPowerShellToolDefinition,
	type ExtensionAPI,
	getAgentDir,
	getShellConfig,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import POWERSHELL from "./powershell-commands.json" with { type: "json" };

export type ShellExecute = ReturnType<typeof createBashToolDefinition>["execute"];

/** Builds a shell tool override's `execute` that runs each call after `adjust` has changed its spawn. */
export type ShellTransport = (pi: ExtensionAPI, adjust?: (spawn: BashSpawnContext) => BashSpawnContext) => ShellExecute;

/**
 * An `execute` for a bash tool override: runs the call like Pi's own bash tool, with the settings' shell and
 * command prefix, after `adjust` has changed the spawn (Shellmode adds its env there).
 */
export const bashExecute: ShellTransport = (pi, adjust = (spawn) => spawn) => {
	return async (toolCallId, params, signal, onUpdate, ctx) => {
		const script = process.platform === "win32" ? join(tmpdir(), `pi-bash-${randomBytes(8).toString("hex")}.sh`) : undefined;
		try {
			const settings = pi.getSettings();
			// Pi's own bash reads the setting through SettingsManager, which expands `~` and Git Bash's `/c/...` form.
			const shellPath = SettingsManager.inMemory({ shellPath: settings.shellPath }).getShellPath();
			const bash = createBashToolDefinition(ctx.cwd, {
				shellPath,
				commandPrefix: settings.shellCommandPrefix,
				spawnHook: (spawn) => {
					const adjusted = adjust(spawn);
					// WSL's bash.exe reads the command from stdin, intact, and could not open a Windows path.
					if (!script || getShellConfig(shellPath).commandTransport === "stdin") return adjusted;
					writeFileSync(script, `${adjusted.command}\n`);
					return { ...adjusted, command: `. ${shellQuote(script.replaceAll("\\", "/"))}` };
				},
			});
			return await bash.execute(toolCallId, params, signal, onUpdate, ctx);
		} finally {
			if (script) rmSync(script, { force: true });
		}
	};
};

/**
 * Runs on its own line before each powershell command. PowerShell 7 writes plain text, where it would put ANSI escapes
 * in Pi's pipes around Select-String matches, table headers and errors. Windows PowerShell 5.1 has no `$PSStyle` and
 * writes no escapes. Like Pi's UTF-8 line, a failure here stays silent.
 */
const POWERSHELL_PRELUDE = "try { if ($PSStyle) { $PSStyle.OutputRendering = 'PlainText' } } catch {}\n";

/**
 * An `execute` for a powershell tool override: Pi's own PowerShell exec, after `adjust` and the prelude. Its `-Command`
 * argument keeps backslashes, both kinds of quotes, non-ASCII text and 20,000-character commands intact in
 * PowerShell 7 and Windows PowerShell 5.1 alike (test/powershell.test.ts), so it needs no script file.
 */
export const powershellExecute: ShellTransport = (_pi, adjust = (spawn) => spawn) => (toolCallId, params, signal, onUpdate, ctx) =>
	createPowerShellToolDefinition(ctx.cwd, {
		spawnHook: (spawn) => {
			const adjusted = adjust(spawn);
			return { ...adjusted, command: `${POWERSHELL_PRELUDE}${adjusted.command}` };
		},
	}).execute(toolCallId, params, signal, onUpdate, ctx);

/** Which names a shell already runs as commands: `fixed` whatever it lists, and the rest as names or paths. */
export interface ShellCommands {
	readonly fixed: readonly string[];
	/** Each `<verb>-<anything>` is a command, whatever the case, as PowerShell's cmdlets are. */
	readonly verbs?: readonly string[];
	/** Rejects when the shell cannot tell. */
	list(pi: ExtensionAPI, signal: AbortSignal): Promise<readonly string[]>;
}

/** The names the shells already run as commands, which a namespace's command must not take. */
export interface CommandInventory {
	/** Whether a shell runs `name`, matched as the shells match a command's name. */
	has(name: string): boolean;
	/** Why each shell that could not list its commands could not. Its fixed names stand in for them. */
	readonly failures: readonly string[];
}

/** POSIX sh's special and intrinsic builtins and its reserved words, and the builtins and keywords that bash 5 and dash add. */
const SH_BUILTINS = (
	"break continue eval exec exit export readonly return set shift times trap unset " +
	"alias bg cd command false fc fg getopts hash jobs kill newgrp pwd read true type ulimit umask unalias wait echo local printf test " +
	"bind builtin caller compgen complete compopt declare dirs disown enable help history let logout mapfile popd pushd readarray shopt " +
	"source suspend typeset case do done elif else esac fi for function if in select then until while coproc time"
).split(" ");

// bash's aliases, builtins, keywords and functions, then each entry of a PATH directory but its directories, which any
// POSIX sh lists, whatever exit and glob options the command prefix set. Only an undotted name is tested, since a dotted
// one is no command name: testing them all takes Git Bash half a second. `compgen -c` would read each file's mode,
// which takes Git Bash many seconds.
const LIST_SH =
	"set +e +f; shopt -u failglob nullglob 2>/dev/null; compgen -abk -A function 2>/dev/null || :; IFS=:; for dir in $PATH; do " +
	"for f in \"${dir:-.}\"/*; do case ${f##*/} in *.*) ;; *) [ -d \"$f\" ] && continue ;; esac; printf '%s\\n' \"$f\"; done; done";

/** Asks bash with the settings' shell and command prefix, as Pi's own bash runs a call. */
export const bashCommands: ShellCommands = {
	fixed: SH_BUILTINS,
	async list(pi, signal) {
		const settings = pi.getSettings();
		let config: ReturnType<typeof getShellConfig>;
		try {
			config = getShellConfig(SettingsManager.inMemory({ shellPath: settings.shellPath }).getShellPath());
		} catch {
			return []; // Pi finds no such shell, which then runs nothing a command could shadow.
		}
		const { shell, args, commandTransport } = config;
		const script = [settings.shellCommandPrefix, LIST_SH].filter(Boolean).join("\n");
		return linesOf(commandTransport === "stdin" ? { file: shell, args, input: script } : { file: shell, args: [...args, script] }, signal);
	},
};

/**
 * Pi starts PowerShell without a profile, so its commands and approved verbs are those of its edition
 * (scripts/powershell-commands.mjs). The programs and scripts on PATH are read here, so it starts no PowerShell.
 */
export const powershellCommands: ShellCommands = {
	fixed: POWERSHELL.commands,
	verbs: POWERSHELL.verbs,
	async list() {
		const env = shellEnv();
		const dirs = (env[pathKey(env)] ?? "").split(delimiter).filter(Boolean);
		const entries = await Promise.all(dirs.map((dir) => readdir(dir, { withFileTypes: true }).catch(() => [])));
		return entries.flat().flatMap((entry) => (entry.isDirectory() ? [] : [entry.name]));
	},
};

/** Lists each of `shells`' commands at once. A shell that fails, or has not answered when `signal` aborts, has its fixed names alone. */
export async function takeInventory(pi: ExtensionAPI, shells: Readonly<Record<string, ShellCommands>>, signal: AbortSignal): Promise<CommandInventory> {
	const names = new Set<string>();
	const verbs = new Set(Object.values(shells).flatMap((commands) => commands.verbs ?? []).map((verb) => verb.toLowerCase()));
	const failures: string[] = [];
	const add = (entries: readonly string[]) => {
		for (const entry of entries) for (const name of commandNames(entry)) names.add(foldCase(name));
	};
	// A program the shell started can hold its pipes past the shell, and a PATH directory on a hung drive never answers.
	const aborted = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
	await Promise.all(
		Object.entries(shells).map(async ([shell, commands]) => {
			add(commands.fixed);
			try {
				add(await Promise.race([commands.list(pi, signal), aborted]));
			} catch (error) {
				failures.push(`${shell}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}),
	);
	return { has: (name) => names.has(foldCase(name)) || (name.includes("-") && verbs.has(name.slice(0, name.indexOf("-")).toLowerCase())), failures };
}

/** A program's file extensions that Windows runs it without, and PowerShell's scripts. */
const RUNNABLE = new Set([".ps1", ...(process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";").filter(Boolean)]);

/** The names a listed entry gives: its last path segment, and on Windows that without an extension it runs without. */
function commandNames(entry: string): string[] {
	const name = entry.slice(entry.lastIndexOf("/") + 1);
	const stem = name.slice(0, -extname(name).length);
	return process.platform === "win32" && RUNNABLE.has(extname(name).toLowerCase()) ? [name, stem] : [name];
}

/** A command's name as the shells match it: Windows and macOS find a command whatever the case it is typed in. */
export function foldCase(name: string): string {
	return process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name;
}

/** Runs `file` with Pi's shell environment, and returns the lines it prints. Rejects when it fails or `signal` aborts. */
export function linesOf({ file, args, input }: { file: string; args: readonly string[]; input?: string }, signal: AbortSignal): Promise<string[]> {
	return new Promise((resolve, reject) => {
		const child = execFile(file, args, { env: shellEnv(), maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
			signal.removeEventListener("abort", end);
			if (error) reject(error);
			else resolve(stdout.split(/\r?\n/));
		});
		// Git Bash's bash.exe runs bash in a process of its own, which outlives a kill of bash.exe, so on Windows an abort
		// ends the child's whole tree. Once the child exits, its process ID may be another's, and a child that never started
		// has none.
		const end = () => {
			if (child.pid === undefined) return;
			if (process.platform === "win32") execFile(TASKKILL, ["/F", "/T", "/PID", String(child.pid)], { windowsHide: true }, () => {});
			else child.kill();
		};
		signal.addEventListener("abort", end, { once: true });
		child.once("exit", () => signal.removeEventListener("abort", end));
		// A shell that exits before it reads its stdin closes the pipe, which must not end Pi's process.
		child.stdin?.on("error", () => {});
		child.stdin?.end(input);
	});
}

const TASKKILL = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");

/** Like Pi's shell environment: the process's, with Pi's own bin dir on PATH. */
function shellEnv(): NodeJS.ProcessEnv {
	const key = pathKey(process.env);
	return { ...process.env, [key]: [join(getAgentDir(), "bin"), process.env[key]].filter(Boolean).join(delimiter) };
}

/** Windows env keys are case-insensitive and usually spell it `Path`. */
export function pathKey(env: NodeJS.ProcessEnv): string {
	return (process.platform === "win32" && Object.keys(env).find((key) => key.toLowerCase() === "path")) || "PATH";
}

function shellQuote(text: string): string {
	return `'${text.replaceAll("'", `'\\''`)}'`;
}
