// Shared by the extension and the plain-JS dispatcher, which Node cannot type-strip under node_modules.

export const ENV = /** @type {const} */ ({
	socket: "SHELLMODE_SOCKET",
	token: "SHELLMODE_TOKEN",
	node: "SHELLMODE_NODE",
	dispatcher: "SHELLMODE_DISPATCHER",
});

/**
 * `dispatcher.mjs --request-file <path>` reads `{ argv, stdin? }` from that UTF-8 JSON file instead of its own
 * arguments and stdin. `bin/tool.ps1` uses it, so text never passes through PowerShell's native argument passing.
 */
export const REQUEST_FILE_FLAG = "--request-file";

export const EXIT = /** @type {const} */ ({
	ok: 0,
	toolError: 1,
	usage: 2,
	unavailable: 3,
});

/**
 * Only `tool [--json] <name> -` (JSON arguments) and `tool [--json] <name> <path>` (a tool's text form) read stdin,
 * so a flag value of `-` stays a value.
 * @param {readonly string[]} argv
 */
export function readsStdin(argv) {
	const rest = argv[0] === "--json" ? argv.slice(1) : argv;
	return rest.length === 2 && !rest[0]?.startsWith("-") && (rest[1] === "-" || !rest[1]?.startsWith("-"));
}

/**
 * @typedef {{ argv: string[], stdin?: string }} ToolInvocation
 * @typedef {ToolInvocation & { token: string, cwd?: string }} BridgeRequest
 * @typedef {{ exitCode: 0 | 1 | 2 | 3, stdout: string, stderr: string }} BridgeReply
 */
