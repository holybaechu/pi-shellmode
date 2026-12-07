// Each tool namespace, such as an MCP server, gets a command of its own: copies of the `tool` shims under the command's
// name, in a directory the session puts on PATH ahead of everything but Shellmode's own bin dir.
import { chmodSync, copyFileSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { NamespaceName } from "./command.ts";

/** One word in bash and PowerShell, and a file name everywhere. */
const COMMAND_NAME = /^[A-Za-z0-9][\w-]*$/;

/** Names no command takes, in lower case: `tool`, and the device names that Windows gives no file. */
const RESERVED = new Set(["tool", "con", "prn", "aux", "nul", ..."123456789".split("").flatMap((digit) => [`com${digit}`, `lpt${digit}`])]);

/** The names among some names that the shells already have as commands, or undefined when a shell could not tell. */
export type ShellsAnswer = readonly string[] | undefined;

export interface NamespaceRegistry {
	/** The command of each namespace that has one. A namespace keeps its command for the session. */
	readonly commands: ReadonlyMap<string, string>;
	/** Holds the commands' shims, once a namespace has a command. */
	readonly dir: string | undefined;
	/**
	 * Gives each namespace that has no command yet its command and shims. `existing` tells which names the shells already
	 * have. True when any namespace got a command.
	 */
	settle(namespaces: readonly NamespaceName[], existing: (names: readonly string[]) => Promise<ShellsAnswer>): Promise<boolean>;
	/**
	 * `settle` for a caller that cannot wait, while the shells answer. It asks once per namespace, and leaves a namespace
	 * the shells could not answer for to `settle`.
	 */
	settleNow(namespaces: readonly NamespaceName[], existing: (names: readonly string[]) => ShellsAnswer): boolean;
	/** Waits for `settle` calls in flight, then removes the shims. */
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
	const askedNow = new Set<string>();
	let dir: string | undefined;
	let queue: Promise<unknown> = Promise.resolve();

	const free = (name: string) => COMMAND_NAME.test(name) && !RESERVED.has(name.toLowerCase()) && !taken.has(name.toLowerCase());

	/** Yields the names to ask the shells about, takes back their answer, and returns whether any namespace got a command. */
	function* name(namespaces: readonly NamespaceName[]): Generator<readonly string[], boolean, ShellsAnswer> {
		const unnamed = new Map(namespaces.flatMap((namespace) => (commands.has(namespace.namespace) ? [] : [[namespace.namespace, candidates(namespace)] as const])));
		let named = false;
		while (unnamed.size > 0) {
			// A few names each, so that one answer usually settles a namespace whose first choice is taken.
			const asked = new Map([...unnamed].map(([namespace, names]) => [namespace, take(names, free, 3)]));
			const existing = yield [...asked.values()].flat();
			if (!existing) return named;
			// `settleNow` may have named some of them while the shells answered `settle`.
			for (const [namespace, names] of asked) {
				const command = names.find((name) => free(name) && !existing.includes(name));
				if (command && !commands.has(namespace)) {
					add(namespace, command);
					named = true;
				}
				if (commands.has(namespace)) unnamed.delete(namespace);
			}
		}
		return named;
	}

	const add = (namespace: string, command: string) => {
		dir ??= mkdtempSync(join(tmpdir(), "shellmode-commands-"));
		for (const shim of shims) copyFileSync(shim, join(dir, command + extname(shim)));
		chmodSync(join(dir, command), 0o755);
		commands.set(namespace, command);
		taken.add(command.toLowerCase());
	};

	return {
		commands,
		get dir() {
			return dir;
		},
		settle(namespaces, existing) {
			const settling = queue.then(async () => {
				const steps = name(namespaces);
				for (let step = steps.next(); ; step = steps.next(await existing(step.value))) if (step.done) return step.value;
			});
			queue = settling.catch(() => {});
			return settling;
		},
		settleNow(namespaces, existing) {
			const steps = name(namespaces.filter(({ namespace }) => !askedNow.has(namespace)));
			for (const { namespace } of namespaces) askedNow.add(namespace);
			for (let step = steps.next(); ; step = steps.next(existing(step.value))) if (step.done) return step.value;
		},
		async dispose() {
			await queue;
			if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
		},
	};
}

/**
 * The names a namespace's command may take, best first. An MCP server's namespace, such as `mcp__ci_runs`, first wants the
 * server's name as the namespace spells it, and another namespace its alias or else its own name. Then comes the
 * fallback, the namespace's name as tool names spell it with `__` turned into `-` (`mcp-ci_runs`), then the fallback
 * numbered from 2.
 */
function* candidates({ namespace, alias }: NamespaceName): Generator<string, never> {
	yield namespace.startsWith("mcp__") ? namespace.slice("mcp__".length) : (alias ?? namespace);
	const fallback = namespace.replace(/[^A-Za-z0-9_]/g, "_").replaceAll("__", "-").replace(/^[_-]+/, "") || "namespace";
	yield fallback;
	for (let number = 2; ; number++) yield `${fallback}-${number}`;
}

/** The next `count` names from `names` that pass `keep`. `names` never ends. */
function take(names: Iterator<string, never>, keep: (name: string) => boolean, count: number): string[] {
	const kept: string[] = [];
	while (kept.length < count) {
		const { value } = names.next();
		if (keep(value) && !kept.includes(value)) kept.push(value);
	}
	return kept;
}
