// How namespaces get their commands. test/mcp.test.ts runs the commands in real sessions.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { NamespaceName } from "../src/command.ts";
import { createNamespaceRegistry, type NamespaceRegistry } from "../src/namespaces.ts";

const SHIMS = ["tool", "tool.ps1"].map((shim) => fileURLToPath(new URL(`../bin/${shim}`, import.meta.url)));
const registries: NamespaceRegistry[] = [];
after(() => Promise.all(registries.map((registry) => registry.dispose())));

function registry(): NamespaceRegistry {
	const created = createNamespaceRegistry(SHIMS);
	registries.push(created);
	return created;
}

/**
 * Names each group of namespaces in turn, where the shells have `programs` as commands and find them whatever the case,
 * as on Windows. Returns the commands.
 */
function commandsOf(programs: readonly string[], ...groups: NamespaceName[][]) {
	const has = new Set(programs.map((program) => program.toLowerCase()));
	const named = registry();
	for (const namespaces of groups) named.name(namespaces, (name) => has.has(name.toLowerCase()));
	return Object.fromEntries(named.commands);
}

test("a namespace takes its server's name, else its fallback, else the fallback with the first free number", () => {
	assert.deepEqual(commandsOf(["git", "mcp-git"], [{ namespace: "mcp__git", alias: "git" }, { namespace: "mcp__web", alias: "web" }]), { mcp__git: "mcp-git-2", mcp__web: "web" });
});

test("a namespace whose fallback is taken or no command name still gets a command", () => {
	assert.deepEqual(commandsOf([], [{ namespace: "tool" }, { namespace: "_internal" }, { namespace: "mcp__tool", alias: "tool" }]), {
		tool: "tool-2",
		_internal: "internal",
		mcp__tool: "mcp-tool",
	});
});

test("namespaces that want the same fallback each get their own command", () => {
	assert.deepEqual(commandsOf(["a_b"], [{ namespace: "mcp__a.b", alias: "a.b" }, { namespace: "mcp__a_b", alias: "a_b" }]), { "mcp__a.b": "mcp-a_b", mcp__a_b: "mcp-a_b-2" });
});

test("an MCP namespace's command is its server's name as the namespace spells it, whichever alias names it", () => {
	assert.deepEqual(commandsOf([], [{ namespace: "mcp__ci_runs", alias: "ci-runs" }]), { mcp__ci_runs: "ci_runs" });
});

test("names that differ only in case are one name, so Tool cannot shadow tool and Docs and docs get two commands", () => {
	assert.deepEqual(commandsOf([], [{ namespace: "mcp__Docs", alias: "Docs" }, { namespace: "mcp__Tool", alias: "Tool" }], [{ namespace: "mcp__docs", alias: "docs" }]), {
		mcp__Docs: "Docs",
		mcp__Tool: "mcp-Tool",
		mcp__docs: "mcp-docs",
	});
});

test("a name Windows reserves for a device never becomes a command", () => {
	assert.deepEqual(commandsOf([], [{ namespace: "mcp__con", alias: "con" }, { namespace: "mcp__LPT1", alias: "LPT1" }, { namespace: "nul" }]), {
		mcp__con: "mcp-con",
		mcp__LPT1: "mcp-LPT1",
		nul: "nul-2",
	});
});

test("every command starts with a letter, since PowerShell reads 123-2, 1gb and 0x10 as numbers", () => {
	assert.deepEqual(commandsOf(["mcp-123"], [{ namespace: "mcp__123", alias: "123" }, { namespace: "1gb" }, { namespace: "0x10", alias: "0x10" }, { namespace: "_" }], [{ namespace: "__1gb" }]), {
		mcp__123: "mcp-123-2",
		"1gb": "namespace-1gb",
		"0x10": "namespace-0x10",
		_: "namespace",
		__1gb: "namespace-1gb-2",
	});
});

test("a namespace tries a bounded number of names, and goes without a command when the shells have them all", () => {
	const named = registry();
	let asked = 0;
	named.name([{ namespace: "mcp__web", alias: "web" }], () => {
		asked++;
		return true;
	});
	assert.deepEqual(Object.fromEntries(named.commands), {});
	assert.equal(named.dir, undefined);
	assert.ok(asked > 2 && asked <= 102, `asked ${asked} names`);
});
