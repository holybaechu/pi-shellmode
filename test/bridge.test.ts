// The bridge a shell call opens for `tool`, and the dispatcher that talks to it, without a Pi session.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type Bridge, type BridgeHandler, openBridge } from "../src/bridge.ts";
import { ENV, EXIT } from "../src/protocol.mjs";

const DISPATCHER = fileURLToPath(new URL("../src/dispatcher.mjs", import.meta.url));
const OK = { exitCode: EXIT.ok, stdout: "", stderr: "" } as const;

/** Opens a bridge whose handler signals `started` when a call reaches it. */
async function bridgeWith(handler: BridgeHandler): Promise<{ bridge: Bridge; started: Promise<void> }> {
	const { promise: started, resolve } = Promise.withResolvers<void>();
	const bridge = await openBridge((call, signal) => {
		resolve();
		return handler(call, signal);
	});
	return { bridge, started };
}

/** Sends one call the way the dispatcher does, and leaves the connection open. */
function call(bridge: Bridge) {
	const socket = connect(bridge.endpoint);
	socket.on("error", () => {});
	socket.write(`${JSON.stringify({ token: bridge.token, command: "tool", argv: ["slow"] })}\n`);
	return socket;
}

test("a tool process that goes away mid-call aborts its call", { timeout: 10_000 }, async () => {
	const { promise: aborted, resolve } = Promise.withResolvers<void>();
	const { bridge, started } = await bridgeWith(
		(_call, signal) =>
			new Promise((settle) => {
				signal.addEventListener("abort", () => {
					resolve();
					settle(OK);
				});
			}),
	);
	try {
		const socket = call(bridge);
		await started;
		socket.destroy();
		await aborted;
	} finally {
		await bridge.close();
	}
});

test("closing the bridge aborts the calls in flight without waiting for one that ignores the abort", { timeout: 10_000 }, async () => {
	let signal: AbortSignal | undefined;
	const { promise: release, resolve } = Promise.withResolvers<void>();
	const { bridge, started } = await bridgeWith(async (_call, callSignal) => {
		signal = callSignal;
		await release;
		return OK;
	});
	call(bridge);
	await started;
	await bridge.close();
	assert.equal(signal?.aborted, true);
	resolve();
});

test("a request split across several chunks arrives whole", { timeout: 10_000 }, async () => {
	const { promise: received, resolve } = Promise.withResolvers<{ command: string; argv: string[]; stdin: string | undefined }>();
	const { bridge } = await bridgeWith(async (call) => {
		resolve(call);
		return OK;
	});
	try {
		// Multi-byte characters land on chunk boundaries, and the text's own newlines are escaped in the JSON line.
		const stdin = "é한\n".repeat(50_000);
		const line = `${JSON.stringify({ token: bridge.token, command: "tool", argv: ["probe", "-"], stdin })}\n`;
		const socket = connect(bridge.endpoint);
		socket.on("error", () => {});
		const bytes = Buffer.from(line);
		for (let at = 0; at < bytes.length; at += 4093) {
			socket.write(bytes.subarray(at, at + 4093));
			await delay(1);
		}
		assert.deepEqual(await received, { command: "tool", argv: ["probe", "-"], stdin });
		socket.destroy();
	} finally {
		await bridge.close();
	}
});

test("tool output piped into a reader that stops early ends quietly", { timeout: 10_000 }, async () => {
	const { bridge } = await bridgeWith(async () => ({ exitCode: EXIT.ok, stdout: "x".repeat(4 << 20), stderr: "" }));
	try {
		const child = spawn(process.execPath, [DISPATCHER, "tool", "big"], {
			env: { ...process.env, [ENV.socket]: bridge.endpoint, [ENV.token]: bridge.token },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stderr = "";
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});
		child.stdout.once("data", () => child.stdout.destroy());
		const code = await new Promise((resolve) => child.on("close", resolve));
		assert.equal(stderr, "");
		assert.equal(code, EXIT.ok);
	} finally {
		await bridge.close();
	}
});

test("a command whose call the bridge rejects names itself", { timeout: 10_000 }, async () => {
	const { bridge } = await bridgeWith(async () => OK);
	try {
		const child = spawn(process.execPath, [DISPATCHER, "zapier", "--list"], {
			env: { ...process.env, [ENV.socket]: bridge.endpoint, [ENV.token]: "not the token" },
			stdio: ["ignore", "ignore", "pipe"],
		});
		let stderr = "";
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});
		const code = await new Promise((resolve) => child.on("close", resolve));
		assert.equal(stderr, "zapier: Shellmode bridge rejected the call\n");
		assert.equal(code, EXIT.unavailable);
	} finally {
		await bridge.close();
	}
});

test("a rejected request without a command is tool's", { timeout: 10_000 }, async () => {
	const { bridge } = await bridgeWith(async () => OK);
	try {
		const socket = connect(bridge.endpoint);
		socket.setEncoding("utf8");
		socket.write(`${JSON.stringify({ token: "not the token", argv: ["--list"] })}\n`);
		let reply = "";
		for await (const chunk of socket) reply += chunk;
		assert.deepEqual(JSON.parse(reply), { exitCode: EXIT.unavailable, stdout: "", stderr: "tool: Shellmode bridge rejected the call\n" });
	} finally {
		await bridge.close();
	}
});
