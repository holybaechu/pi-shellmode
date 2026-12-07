// How each shell override hands its command to the shell. Pi hands bash its command as a `-c` argument. On Windows,
// Git Bash halves every run of backslashes in that argument and silently cuts it near 8K characters, which corrupts
// heredocs and `tool <name> -` JSON. So on Windows the command goes to a script file and bash sources it.
// Also which names each shell already has as commands, so that a namespace's command never shadows one.
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
	type BashSpawnContext,
	createBashToolDefinition,
	createPowerShellToolDefinition,
	type ExtensionAPI,
	getAgentDir,
	getPowerShellConfig,
	getShellConfig,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";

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

/**
 * The command that asks the shell Pi starts which of `names` it already has as commands: builtins, keywords, aliases,
 * functions, and programs on its PATH. It prints each such name on a line. Each name is a word of letters, digits, `_`
 * and `-`. Throws when Pi finds no such shell.
 */
export type ShellCommands = (pi: ExtensionAPI, names: readonly string[]) => CommandsQuery;

export interface CommandsQuery {
	readonly file: string;
	readonly args: readonly string[];
	readonly input?: string;
}

/** Asks bash with the settings' shell and command prefix, as Pi's own bash runs a call. `command -v` works in any POSIX sh. */
export const bashCommands: ShellCommands = (pi, names) => {
	const settings = pi.getSettings();
	const { shell, args, commandTransport } = getShellConfig(SettingsManager.inMemory({ shellPath: settings.shellPath }).getShellPath());
	const query = [settings.shellCommandPrefix, `for name in ${names.join(" ")}; do if command -v "$name" >/dev/null 2>&1; then echo "$name"; fi; done`]
		.filter(Boolean)
		.join("\n");
	return commandTransport === "stdin" ? { file: shell, args, input: query } : { file: shell, args: [...args, query] };
};

/**
 * Asks the PowerShell Pi starts. A name whose first token is no command name there, such as the keyword `if` or the
 * number `1gb`, counts as taken.
 */
export const powershellCommands: ShellCommands = (_pi, names) => {
	const { shell, args } = getPowerShellConfig();
	const query = [
		`foreach ($name in ${names.map((name) => `'${name}'`).join(",")}) {`,
		"$tokens = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($name, [ref]$tokens, [ref]$null);",
		"if (-not ($tokens[0].TokenFlags -band [System.Management.Automation.Language.TokenFlags]::CommandName) -or (Get-Command -Name $name -ErrorAction SilentlyContinue)) { $name } }",
	].join(" ");
	return { file: shell, args: [...args, query] };
};

/**
 * Runs `query` for `names` with Pi's shell environment, and returns the names among `names` it prints: none when Pi finds
 * no such shell, which then shadows nothing, and undefined when the shell fails or times out.
 */
export function commandsAmong(names: readonly string[], query: () => CommandsQuery): Promise<string[] | undefined> {
	const asked = ask(names, query);
	if (Array.isArray(asked)) return Promise.resolve(asked);
	return new Promise((resolve) => {
		const child = execFile(asked.file, asked.args, { env: shellEnv(), timeout: PROBE_TIMEOUT_MS, windowsHide: true }, (error, stdout) =>
			resolve(error ? undefined : among(stdout, names)),
		);
		child.stdin?.end(asked.input);
	});
}

/** {@link commandsAmong}, while the process waits. */
export function commandsAmongNow(names: readonly string[], query: () => CommandsQuery): string[] | undefined {
	const asked = ask(names, query);
	if (Array.isArray(asked)) return asked;
	try {
		const stdout = execFileSync(asked.file, asked.args, { env: shellEnv(), timeout: PROBE_TIMEOUT_MS, windowsHide: true, input: asked.input, encoding: "utf8", stdio: "pipe" });
		return among(stdout, names);
	} catch {
		return undefined;
	}
}

const PROBE_TIMEOUT_MS = 10_000;

/** The query for `names`, or the answer when there is nothing to ask: no names, or no shell. */
function ask(names: readonly string[], query: () => CommandsQuery): CommandsQuery | string[] {
	if (names.length === 0) return [];
	try {
		return query();
	} catch {
		return [];
	}
}

/** Like Pi's shell environment: the process's, with Pi's own bin dir on PATH. */
function shellEnv(): NodeJS.ProcessEnv {
	// Windows env keys are case-insensitive and usually spell it `Path`.
	const pathKey = (process.platform === "win32" && Object.keys(process.env).find((key) => key.toLowerCase() === "path")) || "PATH";
	return { ...process.env, [pathKey]: [join(getAgentDir(), "bin"), process.env[pathKey]].filter(Boolean).join(delimiter) };
}

function among(stdout: string, names: readonly string[]): string[] {
	return stdout.split(/\r?\n/).filter((line) => names.includes(line));
}

function shellQuote(text: string): string {
	return `'${text.replaceAll("'", `'\\''`)}'`;
}
