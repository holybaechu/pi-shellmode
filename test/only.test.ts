// The model sees bash alone, and `tool` reaches the tools whose declarations Shellmode hides.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension } from "../src/index.ts";
import { openSession, type TestSession } from "./session.ts";

describe("the defaults", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({
			extensionFactories: [createShellmodeExtension()],
			tools: ["read", "bash", "edit", "write"],
		});
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("requests declare bash alone, while the hidden tools stay active", async () => {
		const { declared } = await testSession.bash("true");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "edit", "read", "write"]);
	});

	test("the bash description lists the hidden tools that tool can call, with their flags", async () => {
		const { declared } = await testSession.bash("true");
		const description = declared.get("bash")?.description ?? "";
		assert.match(description, /This shell has a `tool` command/);
		assert.match(description, /\n- edit --path <str> --edits <json>: /);
		assert.match(description, /\n- write --path <str> --content <str>: /);
		assert.doesNotMatch(description, /\n- read\b/);
	});

	test("tool edit edits a file although edit is not declared", async () => {
		await writeFile(join(testSession.cwd, "notes.txt"), "alpha\nbeta\n");
		const { output, isError } = await testSession.bash(
			`tool edit --path notes.txt --edits '[{"oldText":"beta","newText":"gamma"}]' && cat notes.txt`,
		);
		assert.equal(isError, false, output);
		assert.match(output, /gamma/);
		assert.equal(await readFile(join(testSession.cwd, "notes.txt"), "utf8"), "alpha\ngamma\n");
	});

	test("the description's tool edit example runs as written and keeps the file's line endings", async () => {
		const { declared } = await testSession.bash("true");
		const example = /^tool edit \S+ <<'EOF'\n[^]*?\nEOF$/m.exec(declared.get("bash")?.description ?? "")?.[0];
		assert.ok(example, "no tool edit example in the bash description");
		await mkdir(join(testSession.cwd, "src"), { recursive: true });
		await writeFile(join(testSession.cwd, "src", "app.js"), "// app\r\nconst retries = 3;\r\n");
		const { output, isError } = await testSession.bash(example);
		assert.equal(isError, false, output);
		assert.equal(await readFile(join(testSession.cwd, "src", "app.js"), "utf8"), "// app\r\nconst retries = 5;\r\n");
	});
});

describe("declare", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({
			// "nosuch" names no tool, so it does nothing.
			extensionFactories: [createShellmodeExtension({ declare: ["edit", "nosuch"] })],
			tools: ["read", "bash", "edit", "write"],
		});
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("requests declare bash and the declared tools, and ignore names that match no tool", async () => {
		const { declared } = await testSession.bash("true");
		assert.deepEqual([...declared.keys()].sort(), ["bash", "edit"]);
		assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "edit", "read", "write"]);
	});

	test("the guidance names the declared edit tool and tool write, with no example", async () => {
		const { declared } = await testSession.bash("true");
		const description = declared.get("bash")?.description ?? "";
		assert.match(description, /^- Make code changes with the `edit` tool, .*create files with `tool write <path> <<'EOF'`\./m);
		assert.doesNotMatch(description, /tool edit |<<<<<<< SEARCH/);
	});

	test("a declared tool stays callable through tool", async () => {
		await writeFile(join(testSession.cwd, "notes.txt"), "alpha\n");
		const { output, isError } = await testSession.bash(`tool edit --path notes.txt --edits '[{"oldText":"alpha","newText":"omega"}]'`);
		assert.equal(isError, false, output);
		assert.equal(await readFile(join(testSession.cwd, "notes.txt"), "utf8"), "omega\n");
	});
});

describe("tools other extensions register for tool search or late", () => {
	let testSession: TestSession;
	let pi: ExtensionAPI;

	/** A deferred tool, which tool search finds and codemode does not list. */
	function deferredTool(api: ExtensionAPI) {
		pi = api;
		api.registerTool({
			name: "lookup_ticket",
			label: "lookup_ticket",
			description: "Look up a ticket.",
			exposure: "deferred",
			parameters: Type.Object({ id: Type.Integer() }),
			execute: async (_toolCallId, params) => ({ content: [{ type: "text", text: `ticket ${params.id}` }], details: undefined }),
		});
	}

	before(async () => {
		// Pi's default minus edit and write leaves read and bash active. An allowlist would unregister the deferred tool.
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), deferredTool], tools: ["-edit", "-write"] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("a deferred tool stays out of the description, which then has no section, and tool still calls it", async () => {
		const { declared, output, isError } = await testSession.bash("tool lookup_ticket --id 7");
		assert.equal(isError, false, output);
		assert.equal(output.trim(), "ticket 7");
		assert.doesNotMatch(declared.get("bash")?.description ?? "", /lookup_ticket|This shell has a `tool` command/);
	});

	test("a bash call reaches every tool for tool --list, and else the tools its words name", () => {
		const reach = pi.getAllTools().find((tool) => tool.name === "bash")?.reachesTools;
		assert.ok(reach, "bash declares no reachesTools");
		assert.equal(reach({ command: "tool --list | head" }), "all");
		assert.deepEqual(reach({ command: "tool mcp__docs__search --q 'x y'" }), ["tool", "mcp__docs__search", "q", "x", "y"]);
		assert.deepEqual(reach({}), []);
		// A command that never mentions tool waits for no server, even when it names one.
		assert.deepEqual(reach({ command: "rg mcp__docs src/" }), []);
	});
});

describe("guidelines of the tools the section lists", () => {
	let testSession: TestSession;

	/** Two tools with guidelines: lookup_ticket stays hidden, and lookup_user is declared. */
	function guidedTools(api: ExtensionAPI) {
		const lookup = (name: string, description: string, guideline: string) =>
			api.registerTool({
				name,
				label: name,
				description,
				promptGuidelines: [guideline, " "],
				parameters: Type.Object({ id: Type.Integer() }),
				execute: async (_toolCallId, params) => ({ content: [{ type: "text", text: `${name} ${params.id}` }], details: undefined }),
			});
		lookup("lookup_ticket", "Look up a ticket.", " Ticket ids are integers without a leading #. ");
		lookup("lookup_user", "Look up a user.", "Look users up by numeric id, not by login.");
	}

	before(async () => {
		// Pi's default tools, so its own edit is active and hidden too. An allowlist would unregister the extension's tools.
		testSession = await openSession({ extensionFactories: [createShellmodeExtension({ declare: ["lookup_user"] }), guidedTools] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("a hidden extension tool's guidelines follow its line in the section", async () => {
		const { declared } = await testSession.bash("true");
		assert.deepEqual([...declared.keys()].sort(), ["bash", "lookup_user"]);
		const description = declared.get("bash")?.description ?? "";
		assert.match(description, /\n- lookup_ticket --id <int>: Look up a ticket\.\n {2}- Ticket ids are integers without a leading #\.\n- /);
	});

	test("Pi's own edit guidelines stay out, because the section replaces its JSON form", async () => {
		const description = (await testSession.declarations()).get("bash")?.description ?? "";
		assert.match(description, /\n- edit --path <str> --edits <json>: /);
		// Pi's edit guidelines, from dist/core/tools/edit.js.
		assert.doesNotMatch(description, /Use edit for targeted changes|Each edits\[\]\.oldText must exactly and uniquely match/);
	});

	test("a declared tool's guidelines stay in the system prompt and are not repeated in the section", async () => {
		const description = (await testSession.declarations()).get("bash")?.description ?? "";
		assert.match(description, /\n- lookup_user --id <int>: Look up a user\.$/);
		assert.doesNotMatch(description, /Look users up by numeric id/);
		assert.match(testSession.session.systemPrompt, /Look users up by numeric id, not by login\./);
	});
});
