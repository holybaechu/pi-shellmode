// Each tool namespace, such as an MCP server, gets a command of its own: copies of the `tool` shims under the command's
// name, in a directory the session puts on PATH ahead of everything but Shellmode's own bin dir.
import { chmodSync, copyFileSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { NamespaceName } from "./command.ts";

/**
 * One word in bash and PowerShell, and a file name everywhere. It starts with a letter, since PowerShell reads a word
 * that starts with a digit, such as `1gb-2`, as a number.
 */
const COMMAND_NAME = /^[A-Za-z][\w-]*$/;

/** Names no command takes, in lower case: `tool`, and the device names that Windows gives no file. */
const RESERVED = new Set(["tool", "con", "prn", "aux", "nul", ..."123456789".split("").flatMap((digit) => [`com${digit}`, `lpt${digit}`])]);

/** How many numbered names a namespace tries after its fallback. */
const NUMBERED = 100;

export interface NamespaceRegistry {
	/** The command of each namespace that has one. A namespace keeps its command for the session. */
	readonly commands: ReadonlyMap<string, string>;
	/** Holds the commands' shims, once a namespace has a command. */
	readonly dir: string | undefined;
	/** Gives each namespace that has no command yet its command and shims. `shellHas` tells whether a shell runs a name already. */
	name(namespaces: readonly NamespaceName[], shellHas: (name: string) => boolean): void;
	/** Removes the shims. */
	dispose(): Promise<void>;
}

/**
 * A namespace's command is the first of its {@link candidates} that is a command name, that no other namespace's command
 * has in any case, and that the shells do not have. Each of `shims` is copied for each command, under the command's name
 * with the shim's extension, and the extensionless copy is made executable.
 */
export function createNamespaceRegistry(shims: readonly string[]): NamespaceRegistry {
	const commands = new Map<string, string>();
	/** The commands, in lower case, since Windows and macOS find a command whatever its case. */
	const taken = new Set<string>();
	let dir: string | undefined;

	return {
		commands,
		get dir() {
			return dir;
		},
		name(namespaces, shellHas) {
			for (const namespace of namespaces) {
				if (commands.has(namespace.namespace)) continue;
				const command = candidates(namespace).find(
					(name) => COMMAND_NAME.test(name) && !RESERVED.has(name.toLowerCase()) && !taken.has(name.toLowerCase()) && !shellHas(name),
				);
				if (!command) continue;
				dir ??= mkdtempSync(join(tmpdir(), "shellmode-commands-"));
				for (const shim of shims) copyFileSync(shim, join(dir, command + extname(shim)));
				chmodSync(join(dir, command), 0o755);
				commands.set(namespace.namespace, command);
				taken.add(command.toLowerCase());
			}
		},
		async dispose() {
			if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
		},
	};
}

/**
 * The names a namespace's command may take, best first. An MCP server's namespace, such as `mcp__ci_runs`, first wants the
 * server's name as the namespace spells it, and another namespace its alias or else its own name. Then comes the
 * fallback, the namespace's name as tool names spell it with `__` turned into `-` (`mcp-ci_runs`), led by `namespace-`
 * when it would not start with a letter, then the fallback numbered from 2.
 */
function candidates({ namespace, alias }: NamespaceName): string[] {
	const spelled = namespace.replace(/[^A-Za-z0-9_]/g, "_").replaceAll("__", "-").replace(/^[_-]+/, "");
	const fallback = /^[A-Za-z]/.test(spelled) ? spelled : ["namespace", spelled].filter(Boolean).join("-");
	return [
		namespace.startsWith("mcp__") ? namespace.slice("mcp__".length) : (alias ?? namespace),
		fallback,
		...Array.from({ length: NUMBERED }, (_, index) => `${fallback}-${index + 2}`),
	];
}
