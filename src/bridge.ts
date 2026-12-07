import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT } from "./protocol.mjs";
import type { BridgeReply, BridgeRequest } from "./protocol.mjs";

/** Answers one invocation of a Shellmode command. `signal` aborts when that process goes away or the bridge closes. */
export type BridgeHandler = (call: { command: string; argv: string[]; stdin: string | undefined }, signal: AbortSignal) => Promise<BridgeReply>;

export interface Bridge {
	readonly endpoint: string;
	readonly token: string;
	/**
	 * Stops accepting calls and aborts the ones in flight without waiting for them, as codemode does: a nested tool
	 * that ignores its signal, or a `tool_call` hook waiting on the user, must not hold the shell call open.
	 */
	close(): Promise<void>;
}

/**
 * One shell call's private endpoint: a named pipe on Windows, elsewhere a socket in a new temp dir that only this
 * user can enter.
 */
export async function openBridge(handler: BridgeHandler): Promise<Bridge> {
	const token = randomBytes(24).toString("hex");
	const dir = process.platform === "win32" ? undefined : await mkdtemp(join(tmpdir(), "shellmode-"));
	const endpoint = dir ? join(dir, "s") : `\\\\.\\pipe\\shellmode-${randomBytes(8).toString("hex")}`;
	const lifetime = new AbortController();
	const sockets = new Set<Socket>();

	const answer = async (line: string, signal: AbortSignal): Promise<BridgeReply> => {
		const request = JSON.parse(line) as Omit<BridgeRequest, "command"> & Partial<Pick<BridgeRequest, "command">>;
		// A request without a command is `tool`'s, as the dispatcher's is without arguments.
		const command = request.command ?? "tool";
		if (signal.aborted || request.token !== token) {
			return { exitCode: EXIT.unavailable, stdout: "", stderr: `${command}: Shellmode bridge rejected the call\n` };
		}
		return handler({ command, argv: request.argv, stdin: request.stdin }, signal);
	};

	const server = createServer((socket) => {
		sockets.add(socket);
		const gone = new AbortController();
		socket.on("close", () => {
			sockets.delete(socket);
			gone.abort();
		});
		socket.on("error", () => socket.destroy());
		socket.setEncoding("utf8");
		let buffered = "";
		const onData = (chunk: string) => {
			const end = chunk.indexOf("\n");
			if (end === -1) {
				buffered += chunk;
				return;
			}
			socket.off("data", onData);
			answer(buffered + chunk.slice(0, end), AbortSignal.any([lifetime.signal, gone.signal])).then(
				(reply) => socket.end(`${JSON.stringify(reply)}\n`),
				() => socket.destroy(),
			);
		};
		socket.on("data", onData);
	});

	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(endpoint, () => {
				server.off("error", reject);
				resolve();
			});
		});
	} catch (error) {
		if (dir) await rm(dir, { recursive: true, force: true });
		throw error;
	}
	// An accept that fails, such as one past the open file limit, fails that one `tool` with exit 3. Unheard, the error
	// would end Pi's process.
	server.on("error", () => {});

	return {
		endpoint,
		token,
		async close() {
			lifetime.abort();
			const closed = new Promise<void>((resolve) => server.close(() => resolve()));
			for (const socket of sockets) socket.destroy();
			await closed;
			if (dir) await rm(dir, { recursive: true, force: true });
		},
	};
}
