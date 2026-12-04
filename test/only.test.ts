// The model sees bash alone, and `tool` reaches the tools whose declarations Shellmode hides.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createCodemodeExtension, createToolSearchExtension, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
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

/**
 * Deferred tools, which tool search finds and codemode does not list: two in the `tickets` namespace, and `lookup_user`
 * in none.
 */
function deferredTools(api: ExtensionAPI) {
	const tickets = { name: "tickets", description: "The ticket tracker\nOne project's tickets." };
	const deferred = (name: string, description: string, namespace?: typeof tickets) =>
		api.registerTool({
			name,
			label: name,
			description,
			exposure: "deferred",
			...(namespace && { namespace }),
			parameters: Type.Object({ id: Type.Integer() }),
			execute: async (_toolCallId, params) => ({ content: [{ type: "text", text: `${name} ${params.id}` }], details: undefined }),
		});
	deferred("tickets_get", "Look up a ticket.", tickets);
	deferred("tickets_close", "Close a ticket.", tickets);
	deferred("lookup_user", "Look up a user.");
}

// Pi's default minus edit and write leaves read and bash active, and the rest adds the tools tool replaces. An allowlist
// would unregister the deferred tools.
const SEARCH_TOOLS = ["-edit", "-write", "+tool_search", "+codemode"];

describe("tools other extensions register for tool search or late", () => {
	let testSession: TestSession;
	let pi: ExtensionAPI;

	before(async () => {
		testSession = await openSession({
			extensionFactories: [
				createShellmodeExtension(),
				createCodemodeExtension(),
				createToolSearchExtension(),
				deferredTools,
				(api) => {
					pi = api;
				},
			],
			tools: SEARCH_TOOLS,
		});
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("requests declare bash alone, because tool replaces tool_search and codemode", async () => {
		const { declared } = await testSession.bash("true");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "codemode", "read", "tool_search"]);
	});

	test("a namespace's deferred tools get one line, and a deferred tool without one is listed with its flags", async () => {
		const { declared } = await testSession.bash("true");
		assert.match(
			declared.get("bash")?.description ?? "",
			/\nTools:\n- lookup_user --id <int>: Look up a user\.\nMore tools, by namespace\. `tool --list \| grep <word>` lists them with their flags:\n- tickets \(2 tools\): The ticket tracker$/,
		);
	});

	test("a tool --list line found with grep is enough to call the tool", async () => {
		const { output, isError } = await testSession.bash("tool --list | grep tickets_get");
		assert.equal(isError, false, output);
		assert.equal(output, "tickets_get --id <int>: Look up a ticket.\n");
		const synopsis = output.slice(0, output.indexOf(":"));
		const called = await testSession.bash(`tool ${synopsis.replace("<int>", "7")}`);
		assert.equal(called.isError, false, called.output);
		assert.equal(called.output.trim(), "tickets_get 7");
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

	// Last, because it activates tickets_get for the rest of the session.
	test("a tool that tool_search loads stays out of the next request, and tool still calls it", async () => {
		const search = await testSession.call("tool_search", { query: "tickets_get", limit: 1 });
		assert.equal(search.isError, false, search.output);
		assert.ok(testSession.session.getActiveToolNames().includes("tickets_get"), search.output);
		const { declared, output, isError } = await testSession.bash("tool tickets_get --id 3");
		assert.equal(isError, false, output);
		assert.equal(output.trim(), "tickets_get 3");
		assert.deepEqual([...declared.keys()], ["bash"]);
	});
});

describe("declare with the tools that tool replaces", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({
			extensionFactories: [
				createShellmodeExtension({ declare: ["tool_search"] }),
				createCodemodeExtension(),
				createToolSearchExtension(),
				deferredTools,
				// A deferred tool with the name of one `tool` leaves to the shell.
				(api) =>
					api.registerTool({
						name: "ls",
						label: "ls",
						description: "List a directory.",
						exposure: "deferred",
						parameters: Type.Object({ id: Type.Integer() }),
						execute: async () => ({ content: [{ type: "text", text: "listed" }], details: undefined }),
					}),
			],
			tools: SEARCH_TOOLS,
		});
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("a declared tool_search stays declared, and codemode stays hidden", async () => {
		const { declared } = await testSession.bash("true");
		assert.deepEqual([...declared.keys()].sort(), ["bash", "tool_search"]);
	});

	// Last, because it activates ls for the rest of the session.
	test("a deferred tool that tool refuses stays declared once tool_search loads it", async () => {
		const search = await testSession.call("tool_search", { query: "ls", limit: 1 });
		assert.match(search.output, /^Loaded 1 tool\b[^]*\n- ls: /);
		const { declared } = await testSession.bash("tool ls --id 1");
		assert.deepEqual([...declared.keys()].sort(), ["bash", "ls", "tool_search"]);
		assert.match((await testSession.bash("tool ls --id 1")).output, /unknown tool "ls"/);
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
