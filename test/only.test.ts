// The model sees bash alone, and `tool` reaches the tools whose declarations Shellmode hides.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createCodemodeExtension, createToolSearchExtension, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension } from "../src/index.ts";
import { openSession, type TestSession } from "./session.ts";

describe("Pi's default tools, and no extension tools", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension()] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("requests declare bash alone, while the hidden tools stay active", async () => {
		const { declared } = await testSession.bash("true");
		assert.deepEqual([...declared.keys()], ["bash"]);
		assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "edit", "read", "write"]);
	});

	test("the bash description is Pi's own, because tool has nothing to call", async () => {
		const plain = await openSession({});
		try {
			const pis = (await plain.declarations()).get("bash")?.description;
			assert.ok(pis, "Pi declared no bash");
			assert.equal((await testSession.declarations()).get("bash")?.description, pis);
		} finally {
			await plain.dispose();
		}
	});

	test("tool refuses Pi's edit and write with exit 2, in every form, and leaves the file alone", async () => {
		const notes = join(testSession.cwd, "notes.txt");
		await writeFile(notes, "alpha\n");
		const edits = JSON.stringify([{ oldText: "alpha", newText: "omega" }]);
		const calls: [string, string][] = [
			["edit", `--path notes.txt --edits '${edits}'`],
			["edit", `- <<'EOF'\n${JSON.stringify({ path: "notes.txt", edits: JSON.parse(edits) })}\nEOF`],
			["write", "--path notes.txt --content omega"],
			["write", "notes.txt <<'EOF'\nomega\nEOF"],
		];
		for (const [name, args] of calls) {
			const { output } = await testSession.bash(`tool ${name} ${args}\necho "exit=$?"`);
			assert.equal(output, `unknown tool "${name}". Run tool --list\nexit=2\n`);
		}
		assert.equal(await readFile(notes, "utf8"), "alpha\n");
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

	test("the model calls the declared edit itself", async () => {
		await writeFile(join(testSession.cwd, "notes.txt"), "alpha\n");
		const { output, isError } = await testSession.call("edit", { path: "notes.txt", edits: [{ oldText: "alpha", newText: "omega" }] });
		assert.equal(isError, false, output);
		assert.equal(await readFile(join(testSession.cwd, "notes.txt"), "utf8"), "omega\n");
	});

	test("a declared edit is still no tool command", async () => {
		const { output } = await testSession.bash('tool edit --path notes.txt\necho "exit=$?"');
		assert.equal(output, 'unknown tool "edit". Run tool --list\nexit=2\n');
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
const PLUS_REPLACED_TOOLS = ["-edit", "-write", "+tool_search", "+codemode"];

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
			tools: PLUS_REPLACED_TOOLS,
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
			/\nTools:\n- lookup_user --id <int>: Look up a user\.\nEach namespace below is a command that works like `tool`: .*\n- tickets \(2 tools\): The ticket tracker$/,
		);
	});

	test("tool --list names the namespace's command, and a line of its list is enough to call the tool", async () => {
		assert.equal((await testSession.bash("tool --list")).output, "lookup_user --id <int>: Look up a user.\ntickets: 2 tools. tickets --list lists them\n");
		const { output, isError } = await testSession.bash("tickets --list | grep tickets_get");
		assert.equal(isError, false, output);
		assert.equal(output, "tickets_get --id <int>: Look up a ticket.\n");
		const synopsis = output.slice(0, output.indexOf(":"));
		const called = await testSession.bash(`tickets ${synopsis.replace("<int>", "7")}`);
		assert.equal(called.isError, false, called.output);
		assert.equal(called.output.trim(), "tickets_get 7");
	});

	test("a bash call reaches every tool for tool --list, the namespaces whose commands it runs, and else the tools its words name", async () => {
		await testSession.bash("true");
		const reach = pi.getAllTools().find((tool) => tool.name === "bash")?.reachesTools;
		assert.ok(reach, "bash declares no reachesTools");
		assert.equal(reach({ command: "tool --list | head" }), "all");
		assert.deepEqual(reach({ command: "tool lookup_user --id 'x y'" }), ["tool", "lookup_user", "--id", "x", "y"]);
		assert.deepEqual(reach({ command: "tickets --list" }), ["tickets"]);
		assert.deepEqual(reach({}), []);
		// A command that never mentions tool or a namespace's command waits for no server, even when it names one.
		assert.deepEqual(reach({ command: "rg mcp__docs src/" }), []);
	});

	// Last, because it activates tickets_get for the rest of the session.
	test("a tool that tool_search loads stays out of the next request, and its command still calls it", async () => {
		const search = await testSession.call("tool_search", { query: "tickets_get", limit: 1 });
		assert.equal(search.isError, false, search.output);
		assert.ok(testSession.session.getActiveToolNames().includes("tickets_get"), search.output);
		const { declared, output, isError } = await testSession.bash("tickets tickets_get --id 3");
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
			tools: PLUS_REPLACED_TOOLS,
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
		// Pi's default tools, so its own edit and write are active too. An allowlist would unregister the extension's tools.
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

	test("the section lists the extension's tools and says nothing of Pi's edit and write", async () => {
		const description = (await testSession.declarations()).get("bash")?.description ?? "";
		assert.match(description, /\nTools:\n- lookup_ticket --id <int>: .*\n {2}- .*\n- lookup_user --id <int>: Look up a user\.$/);
		// No edit guidance, no search/replace markers, and none of Pi's edit guidelines.
		assert.doesNotMatch(description, /\b(edit|write)\b|<{7}|>{7}/);
	});

	test("a declared extension tool stays callable through tool", async () => {
		const { output, isError } = await testSession.bash("tool lookup_user --id 7");
		assert.equal(isError, false, output);
		assert.equal(output.trim(), "lookup_user 7");
	});

	test("a declared tool's guidelines stay in the system prompt and are not repeated in the section", async () => {
		const description = (await testSession.declarations()).get("bash")?.description ?? "";
		assert.match(description, /\n- lookup_user --id <int>: Look up a user\.$/);
		assert.doesNotMatch(description, /Look users up by numeric id/);
		assert.match(testSession.session.systemPrompt, /Look users up by numeric id, not by login\./);
	});
});
