// How namespaces get their commands. test/mcp.test.ts runs the commands in real sessions.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { NamespaceName } from "../src/command.ts";
import { createNamespaceRegistry, type NamespaceRegistry } from "../src/namespaces.ts";

const SHIMS = ["tool", "tool.ps1"].map((shim) => fileURLToPath(new URL(`../bin/${shim}`, import.meta.url)));
const registries: NamespaceRegistry[] = [];
after(() => Promise.all(registries.map((registry) => registry.dispose())));

/**
 * A registry whose shells have `programs` as commands. They find them whatever the case, as on Windows. `answers`, when
 * given, replaces the shells' answers in turn.
 */
function registryWith(programs: readonly string[], ...answers: (readonly string[] | undefined)[]) {
	const has = new Set(programs.map((program) => program.toLowerCase()));
	const existing = async (names: readonly string[]) => (answers.length > 0 ? answers.shift() : names.filter((name) => has.has(name.toLowerCase())));
	const registry = createNamespaceRegistry(SHIMS);
	registries.push(registry);
	return {
		registry,
		/** Settles each group of namespaces in turn, and returns the commands. */
		async settle(...groups: NamespaceName[][]) {
			for (const namespaces of groups) await registry.settle(namespaces, existing);
			return Object.fromEntries(registry.commands);
		},
	};
}

test("a namespace takes its server's name, else its fallback, else the fallback with the first free number", async () => {
	const { settle } = registryWith(["git", "mcp-git"]);
	assert.deepEqual(await settle([{ namespace: "mcp__git", alias: "git" }, { namespace: "mcp__web", alias: "web" }]), { mcp__git: "mcp-git-2", mcp__web: "web" });
});

test("a namespace whose fallback is taken or no command name still gets a command", async () => {
	const { settle } = registryWith([]);
	assert.deepEqual(await settle([{ namespace: "tool" }, { namespace: "_internal" }, { namespace: "mcp__tool", alias: "tool" }]), {
		tool: "tool-2",
		_internal: "internal",
		mcp__tool: "mcp-tool",
	});
});

test("namespaces that want the same fallback each get their own command", async () => {
	const { settle } = registryWith(["a_b"]);
	assert.deepEqual(await settle([{ namespace: "mcp__a.b", alias: "a.b" }, { namespace: "mcp__a_b", alias: "a_b" }]), { "mcp__a.b": "mcp-a_b", mcp__a_b: "mcp-a_b-2" });
});

test("an MCP namespace's command is its server's name as the namespace spells it, whichever alias names it", async () => {
	const { settle } = registryWith([]);
	assert.deepEqual(await settle([{ namespace: "mcp__ci_runs", alias: "ci-runs" }]), { mcp__ci_runs: "ci_runs" });
});

test("names that differ only in case are one name, so Tool cannot shadow tool and Docs and docs get two commands", async () => {
	const { settle } = registryWith([]);
	assert.deepEqual(await settle([{ namespace: "mcp__Docs", alias: "Docs" }, { namespace: "mcp__Tool", alias: "Tool" }], [{ namespace: "mcp__docs", alias: "docs" }]), {
		mcp__Docs: "Docs",
		mcp__Tool: "mcp-Tool",
		mcp__docs: "mcp-docs",
	});
});

test("a name Windows reserves for a device never becomes a command", async () => {
	const { settle } = registryWith([]);
	assert.deepEqual(await settle([{ namespace: "mcp__con", alias: "con" }, { namespace: "mcp__LPT1", alias: "LPT1" }, { namespace: "nul" }]), {
		mcp__con: "mcp-con",
		mcp__LPT1: "mcp-LPT1",
		nul: "nul-2",
	});
});

test("shells that cannot tell which names they have give no command, and a later settle asks again", async () => {
	const { settle } = registryWith([], undefined, ["web"]);
	assert.deepEqual(await settle([{ namespace: "mcp__web", alias: "web" }]), {});
	assert.deepEqual(await settle([{ namespace: "mcp__web", alias: "web" }]), { mcp__web: "mcp-web" });
});
