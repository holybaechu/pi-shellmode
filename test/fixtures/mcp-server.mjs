// A minimal MCP server on stdio, with two tools: echo and upper. It answers `initialize` after the milliseconds its first
// argument gives, so a test can call its tools before it connects.
import { createInterface } from "node:readline";

const text = { type: "object", properties: { text: { type: "string" } }, required: ["text"] };
const TOOLS = [
	{ name: "echo", description: "Echo text back", inputSchema: text },
	{ name: "upper", description: "Upper-case text", inputSchema: text },
];
const send = (/** @type {object} */ message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const delayMs = Number(process.argv[2] ?? 0);

createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	if (id === undefined) return;
	switch (method) {
		case "initialize":
			return setTimeout(() => send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "demo", version: "1.0.0" } } }), delayMs);
		case "tools/list":
			return send({ id, result: { tools: TOOLS } });
		case "tools/call": {
			const { text } = params.arguments;
			return send({ id, result: { content: [{ type: "text", text: params.name === "upper" ? text.toUpperCase() : `echo: ${text}` }] } });
		}
		case "ping":
			return send({ id, result: {} });
		default:
			return send({ id, error: { code: -32601, message: `no ${method}` } });
	}
});
