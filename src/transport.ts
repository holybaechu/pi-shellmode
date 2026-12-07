// How each shell override hands its command to the shell. Pi hands bash its command as a `-c` argument. On Windows,
// Git Bash halves every run of backslashes in that argument and silently cuts it near 8K characters, which corrupts
// heredocs and `shellmode <group> <tool> -` JSON. So on Windows the command goes to a script file and bash sources it.
import { randomBytes } from "node:crypto";
import { accessSync, constants, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
	type BashSpawnContext,
	createBashToolDefinition,
	createPowerShellToolDefinition,
	type ExtensionAPI,
	getAgentDir,
	getShellConfig,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { Shell } from "./command.ts";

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

/** Windows env keys are case-insensitive and usually spell it `Path`. */
export function pathKey(env: NodeJS.ProcessEnv): string {
	return (process.platform === "win32" && Object.keys(env).find((key) => key.toLowerCase() === "path")) || "PATH";
}

/** What each shell on Windows adds to a bare name to run it. Git Bash runs no other extension of PATHEXT, and PowerShell no file without one. */
const WINDOWS_EXTENSIONS: Record<Shell, () => string[]> = {
	bash: () => ["", ".exe"],
	powershell: () => [...(process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").toLowerCase().split(";").filter(Boolean), ".ps1"],
};

/**
 * The first program named `name` that one of `shells` would run, on the PATH that Pi gives its shells: Pi's bin dir,
 * then the process's PATH. Reads the directories, and starts no shell.
 */
export function findProgram(name: string, shells: readonly Shell[]): string | undefined {
	const windows = process.platform === "win32";
	const path = (process.env[pathKey(process.env)] ?? "").split(delimiter).map((dir) => (windows ? dir.replace(/^"(.*)"$/, "$1") : dir));
	const dirs = [join(getAgentDir(), "bin"), ...path].filter(Boolean);
	const extensions = windows ? [...new Set(shells.flatMap((shell) => WINDOWS_EXTENSIONS[shell]()))] : [""];
	return dirs.flatMap((dir) => extensions.map((extension) => join(dir, name + extension))).find(isProgram);
}

function isProgram(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function shellQuote(text: string): string {
	return `'${text.replaceAll("'", `'\\''`)}'`;
}
