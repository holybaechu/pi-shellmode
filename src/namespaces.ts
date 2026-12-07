// Each tool namespace, such as an MCP server, gets a command of its own: copies of the `tool` shims under the command's
// name, in a directory the session puts on PATH ahead of everything else.
import { chmod, copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { NamespaceName } from "./command.ts";

/** One word in bash and PowerShell, and a file name everywhere. */
const COMMAND_NAME = /^[A-Za-z0-9][\w-]*$/;

export interface NamespaceRegistry {
	/** The command of each namespace that has one. A namespace keeps its command for the session. */
	readonly commands: ReadonlyMap<string, string>;
	/** Holds the commands' shims, once a namespace has a command. */
	readonly dir: string | undefined;
	/** Gives each namespace that has no command yet its command and shims. True when any got one. */
	settle(namespaces: readonly NamespaceName[]): Promise<boolean>;
	/** Waits for `settle` calls in flight, then removes the shims. */
	dispose(): Promise<void>;
}

/**
 * `existing` returns the names among its argument that the shells already have as commands. A namespace's command is its
 * alias, or its own name when it has none, unless that is one of them or no command name. Then it is {@link renamed}.
 * Each of `shims` is copied for each command, under the command's name with the shim's extension, and the extensionless
 * copy is made executable.
 */
export function createNamespaceRegistry(existing: (names: readonly string[]) => Promise<readonly string[]>, shims: readonly string[]): NamespaceRegistry {
	const commands = new Map<string, string>();
	let dir: string | undefined;
	let queue: Promise<unknown> = Promise.resolve();

	const settle = async (namespaces: readonly NamespaceName[]): Promise<boolean> => {
		/** Each new namespace's first choice: its alias, else its own name. */
		const fresh = new Map<string, string>();
		for (const { namespace, alias } of namespaces) if (!commands.has(namespace) && !fresh.has(namespace)) fresh.set(namespace, alias ?? namespace);
		if (fresh.size === 0) return false;
		const taken = new Set([...(await existing([...fresh.values()].filter((name) => COMMAND_NAME.test(name)))), "tool", ...commands.values()]);
		let settled = false;
		for (const [namespace, wanted] of fresh) {
			const command = COMMAND_NAME.test(wanted) && !taken.has(wanted) ? wanted : renamed(namespace);
			if (!COMMAND_NAME.test(command) || taken.has(command)) continue;
			dir ??= await mkdtemp(join(tmpdir(), "shellmode-commands-"));
			for (const shim of shims) await copyFile(shim, join(dir, command + extname(shim)));
			await chmod(join(dir, command), 0o755);
			commands.set(namespace, command);
			taken.add(command);
			settled = true;
		}
		return settled;
	};

	return {
		commands,
		get dir() {
			return dir;
		},
		settle(namespaces) {
			const settling = queue.then(() => settle(namespaces));
			queue = settling.catch(() => {});
			return settling;
		},
		async dispose() {
			await queue;
			if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
		},
	};
}

/** `mcp__git` is `mcp-git`: the namespace's name as tool names spell it, with `__` turned into `-`. */
function renamed(namespace: string): string {
	return namespace.replace(/[^A-Za-z0-9_]/g, "_").replaceAll("__", "-");
}
