// Shellmode's command: forwards the command and its argv to the shell call's bridge, and replays its reply. The sh shim
// passes them as its own arguments, the PowerShell shim as a request file (src/shims.ts).
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { ENV, EXIT, REQUEST_FILE_FLAG } from "./protocol.mjs";

// A reader that stops early, such as `shellmode <group> <tool> | head -1`, closes the pipe. The rest of the output has nowhere to go.
for (const stream of [process.stdout, process.stderr]) {
	stream.on("error", (error) => {
		if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EPIPE") throw error;
	});
}

const [first = "", ...rest] = process.argv.slice(2);
const fromFile = first === REQUEST_FILE_FLAG;
const invocation = fromFile ? readRequest(rest[0] ?? "") : { command: first, argv: rest };
const command = invocation?.command;
const endpoint = process.env[ENV.socket];
const token = process.env[ENV.token];

if (!invocation) {
	process.exitCode = EXIT.unavailable;
} else if (!endpoint || !token) {
	process.stderr.write(`${command}: no Shellmode bridge here; \`${command}\` only works inside Pi's bash and powershell tools\n`);
	process.exitCode = EXIT.unavailable;
} else {
	try {
		/** @type {import("./protocol.mjs").BridgeReply} */
		const reply = JSON.parse(await send(endpoint, JSON.stringify({ token, ...invocation })));
		process.stdout.write(reply.stdout);
		process.stderr.write(reply.stderr);
		process.exitCode = reply.exitCode;
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		process.stderr.write(`${command}: Shellmode bridge unavailable (${reason}); the shell call that started this command has ended\n`);
		process.exitCode = EXIT.unavailable;
	}
}

/** The PowerShell shim's request, or undefined once it has said why the file cannot be read. */
function readRequest(/** @type {string} */ path) {
	try {
		/** @type {import("./protocol.mjs").ToolInvocation} */
		const { command, argv } = JSON.parse(readFileSync(path, "utf8"));
		return { command, argv };
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		process.stderr.write(`Shellmode request file ${path} unreadable (${reason})\n`);
		return undefined;
	}
}

function send(/** @type {string} */ path, /** @type {string} */ line) {
	return new Promise((resolve, reject) => {
		const socket = connect(path);
		let data = "";
		socket.setEncoding("utf8");
		socket.on("connect", () => socket.write(`${line}\n`));
		socket.on("data", (chunk) => {
			data += chunk;
		});
		socket.on("error", reject);
		socket.on("close", () => {
			const end = data.indexOf("\n");
			if (end === -1) reject(new Error("connection closed without a reply"));
			else resolve(data.slice(0, end));
		});
	});
}
