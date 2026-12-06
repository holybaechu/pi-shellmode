// Pi's MCP extension with a real stdio server: its tools are deferred, and Shellmode reaches them through `tool`.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	createCodemodeExtension,
	createMcpExtension,
	createToolSearchExtension,
	type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { createShellmodeExtension } from "../src/index.ts";
import { openSession, type ShellResult, type TestSession } from "./session.ts";

const SERVER = fileURLToPath(new URL("./fixtures/mcp-server.mjs", import.meta.url));

for (const exposure of ["deferred", "codemode"] as const) {
	describe(`an MCP server at ${exposure} exposure`, () => {
		let testSession: TestSession;
		let logDir: string;
		let first: ShellResult;

		before(async () => {
			logDir = await mkdtemp(join(tmpdir(), "shellmode-mcp-"));
			const server = (pi: ExtensionAPI) =>
				pi.registerMcpServer("demo", { command: process.execPath, args: [SERVER], exposure, description: "Echoes text back" });
			// No mcp.json: the test's server is the only one.
			const mcp = createMcpExtension({ loadConfig: () => ({ servers: [], errors: [] }), logPath: join(logDir, "mcp.log") });
			// Pi loads its MCP extension after every other one.
			testSession = await openSession({
				extensionFactories: [createShellmodeExtension(), createCodemodeExtension(), createToolSearchExtension(), server, mcp],
			});
			// The MCP extension starts its servers once the session binds its extensions.
			await testSession.session.bindExtensions({});
			// The call waits for the server to connect, because bash tells Pi which tools the command names.
			first = await testSession.bash("tool mcp__demo__upper --text hi");
		});

		after(async () => {
			await testSession?.dispose();
			await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
		});

		test("tool calls the server's tools", async () => {
			assert.equal(first.isError, false, first.output);
			assert.equal(first.output.trim(), "HI");
			const { output, isError } = await testSession.bash("tool mcp__demo__echo --text hi");
			assert.equal(isError, false, output);
			assert.equal(output.trim(), "echo: hi");
		});

		test("requests declare bash alone, whose description has the server's namespace", async () => {
			const { declared } = await testSession.bash("true");
			assert.deepEqual([...declared.keys()], ["bash"]);
			assert.match(declared.get("bash")?.description ?? "", /\nMore tools, by namespace\. .*\n- mcp__demo \(2 tools\): Echoes text back$/);
		});

		test("the mcp_servers section the model receives points at tool, from the first request on", async () => {
			const { system } = await testSession.bash("true");
			for (const prompt of [first.system, system]) {
				assert.equal(
					/<mcp_servers>\n([^]*?)\n<\/mcp_servers>/.exec(prompt)?.[1],
					"MCP servers whose tools are not declared to you. Their tools run through the shell's `tool` command: `tool --list` lists them with their flags, `tool <name> --key value` runs one, and `tool <name> --help` describes it.\n- mcp__demo: Echoes text back",
				);
			}
		});

		test("a grep of tool --list finds the server's tools with their flags", async () => {
			const { output, isError } = await testSession.bash("tool --list | grep mcp__demo");
			assert.equal(isError, false, output);
			assert.deepEqual(output.trim().split("\n").sort(), ["mcp__demo__echo --text <str>: Echo text back", "mcp__demo__upper --text <str>: Upper-case text"]);
		});
	});
}
