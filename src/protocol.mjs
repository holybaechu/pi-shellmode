// Shared by the extension and the plain-JS dispatcher, which Node cannot type-strip under node_modules.

export const ENV = /** @type {const} */ ({
	socket: "SHELLMODE_SOCKET",
	token: "SHELLMODE_TOKEN",
	node: "SHELLMODE_NODE",
	dispatcher: "SHELLMODE_DISPATCHER",
});

/**
 * `dispatcher.mjs <command> <arg>...` runs the command with its arguments, and reads stdin for `-`. Each shim passes the
 * command's name. `dispatcher.mjs --request-file <path>` reads `{ command, argv, stdin? }` from that UTF-8 JSON file
 * instead. The PowerShell shim uses it, so text never passes through PowerShell's native argument passing.
 */
export const REQUEST_FILE_FLAG = "--request-file";

export const EXIT = /** @type {const} */ ({
	ok: 0,
	toolError: 1,
	usage: 2,
	unavailable: 3,
});

/**
 * Only `<command> [--json] <group> [--json] <tool> -` reads stdin, so a flag value of `-` stays a value.
 * @param {readonly string[]} argv
 */
export function readsStdin(argv) {
	const words = argv[0] === "--json" ? argv.slice(1) : argv;
	const named = words.length === 4 && words[1] === "--json" ? [words[0], ...words.slice(2)] : words;
	return named.length === 3 && named[2] === "-" && named.slice(0, 2).every((word) => !word?.startsWith("-"));
}

/**
 * @typedef {{ command: string, argv: string[], stdin?: string }} ToolInvocation
 * @typedef {ToolInvocation & { token: string }} BridgeRequest
 * @typedef {{ exitCode: 0 | 1 | 2 | 3, stdout: string, stderr: string }} BridgeReply
 */
