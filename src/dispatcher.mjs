// The `tool` command: forwards argv (and stdin for `-` and text forms) to the shell call's bridge with the shell's
// working directory, and replays its reply.
// `bin/tool` passes them as its own arguments and stdin, `bin/tool.ps1` as a request file.
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { ENV, EXIT, readsStdin, REQUEST_FILE_FLAG } from "./protocol.mjs";

// A reader that stops early, such as `tool <name> | head -1`, closes the pipe. The rest of the output has nowhere to go.
for (const stream of [process.stdout, process.stderr]) {
	stream.on("error", (error) => {
		if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EPIPE") throw error;
	});
}

const args = process.argv.slice(2);
const endpoint = process.env[ENV.socket];
const token = process.env[ENV.token];

if (!endpoint || !token) {
	process.stderr.write("tool: no Shellmode bridge here; `tool` only works inside Pi's bash and powershell tools\n");
	process.exitCode = EXIT.unavailable;
} else {
	const requestFile = args.length === 2 && args[0] === REQUEST_FILE_FLAG ? args[1] : undefined;
	/** @type {import("./protocol.mjs").ToolInvocation} */
	const invocation =
		requestFile === undefined
			? { argv: args, stdin: readsStdin(args) ? await readStdin() : undefined }
			: JSON.parse(readFileSync(requestFile, "utf8"));
	try {
		/** @type {import("./protocol.mjs").BridgeReply} */
		const reply = JSON.parse(await send(endpoint, JSON.stringify({ token, ...invocation, cwd: shellDirectory() })));
		process.stdout.write(reply.stdout);
		process.stderr.write(reply.stderr);
		process.exitCode = reply.exitCode;
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		process.stderr.write(`tool: Shellmode bridge unavailable (${reason}); the shell call that started this command has ended\n`);
		process.exitCode = EXIT.unavailable;
	}
}

/** Where the shell is, or nothing on Linux and macOS when a command removed that directory. */
function shellDirectory() {
	try {
		return process.cwd();
	} catch {
		return undefined;
	}
}

async function readStdin() {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	return Buffer.concat(chunks).toString("utf8");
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
