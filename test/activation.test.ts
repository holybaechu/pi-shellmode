// Shellmode overrides the shells Pi provides, but which of them are active stays Pi's selection.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createShellmodeExtension } from "../src/index.ts";
import { openSession, type SessionOptions } from "./session.ts";

const SELECTIONS: Record<string, Omit<SessionOptions, "extensionFactories">> = {
	"Pi's default": {},
	"--tools +powershell,-bash": { tools: ["+powershell", "-bash"] },
	"--tools +powershell": { tools: ["+powershell"] },
	"--tools read,powershell,edit": { tools: ["read", "powershell", "edit"] },
	"--tools read,bash,edit,write": { tools: ["read", "bash", "edit", "write"] },
	'"defaultTools": ["-bash", "+powershell"]': { defaultTools: ["-bash", "+powershell"] },
	'"defaultTools": ["read", "powershell", "edit", "write"]': { defaultTools: ["read", "powershell", "edit", "write"] },
	'"defaultTools": ["read", "edit"]': { defaultTools: ["read", "edit"] },
};

async function activeTools(selection: SessionOptions): Promise<string[]> {
	const testSession = await openSession(selection);
	try {
		return testSession.session.getActiveToolNames().sort();
	} finally {
		await testSession.dispose();
	}
}

for (const [name, selection] of Object.entries(SELECTIONS)) {
	test(`with ${name}, Shellmode leaves the active tools as Pi selects them`, async () => {
		const withoutShellmode = await activeTools(selection);
		const withShellmode = await activeTools({ ...selection, extensionFactories: [createShellmodeExtension()] });
		assert.deepEqual(withShellmode, withoutShellmode);
	});
}

test("with Pi's default selection, bash is active and declared alone, and powershell stays inactive", async () => {
	const testSession = await openSession({ extensionFactories: [createShellmodeExtension()] });
	try {
		assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["bash", "edit", "read", "write"]);
		assert.deepEqual([...(await testSession.declarations()).keys()], ["bash"]);
	} finally {
		await testSession.dispose();
	}
});
