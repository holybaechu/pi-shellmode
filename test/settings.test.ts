// Shellmode's options from Pi's settings.json: each key of the `shellmode` setting applies unless the factory sets it,
// and a key of the wrong shape is left out with a warning.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { createShellmodeExtension } from "../src/index.ts";
import { resolveConfig } from "../src/settings.ts";
import { openSession, probeTool, recordUI, type TestSession } from "./session.ts";

const DEFAULTS = { command: "shellmode", declare: [], outputCap: { maxBytes: 32_768, maxLines: 1_000 } };

/** `seq 1 1000`'s output. */
const THOUSAND = `${Array.from({ length: 1000 }, (_, index) => index + 1).join("\n")}\n`;

describe("resolveConfig", () => {
	test("with no setting and no option, uses the defaults", () => {
		assert.deepEqual(resolveConfig({}, undefined), { config: DEFAULTS, problems: [] });
		assert.deepEqual(resolveConfig({}, {}), { config: DEFAULTS, problems: [] });
	});

	test("takes each key the setting gives", () => {
		const raw = { command: "myagent", declare: ["edit"], outputCap: false };
		assert.deepEqual(resolveConfig({}, raw), { config: raw, problems: [] });
	});

	test("lets each option the factory sets win over the setting's, key by key", () => {
		const raw = { command: "fromsettings", declare: ["edit"], outputCap: false };
		assert.deepEqual(resolveConfig({ command: "myagent" }, raw).config, { command: "myagent", declare: ["edit"], outputCap: false });
		assert.deepEqual(resolveConfig({ declare: [] }, raw).config, { command: "fromsettings", declare: [], outputCap: false });
		assert.deepEqual(resolveConfig({ outputCap: { maxBytes: 100, maxLines: 5 } }, raw).config.outputCap, { maxBytes: 100, maxLines: 5 });
		assert.equal(resolveConfig({ outputCap: false }, { outputCap: { maxLines: 5 } }).config.outputCap, false);
	});

	test("fills an outputCap limit the setting leaves out from the default", () => {
		assert.deepEqual(resolveConfig({}, { outputCap: { maxLines: 10 } }).config.outputCap, { maxBytes: 32_768, maxLines: 10 });
		assert.deepEqual(resolveConfig({}, { outputCap: { maxBytes: 2000 } }).config.outputCap, { maxBytes: 2000, maxLines: 1_000 });
		assert.deepEqual(resolveConfig({}, { outputCap: {} }).config.outputCap, DEFAULTS.outputCap);
	});

	test("fills an outputCap limit the factory option leaves out from the default", () => {
		assert.deepEqual(resolveConfig({ outputCap: { maxLines: 10 } }, undefined).config.outputCap, { maxBytes: 32_768, maxLines: 10 });
		assert.deepEqual(resolveConfig({ outputCap: { maxBytes: 2000 } }, { outputCap: false }).config.outputCap, { maxBytes: 2000, maxLines: 1_000 });
	});

	test("leaves out a key of the wrong shape with one warning that says what it uses, and keeps the others", () => {
		assert.deepEqual(resolveConfig({}, { command: "1pi", declare: ["edit"] }), {
			config: { ...DEFAULTS, declare: ["edit"] },
			problems: [
				'Shellmode: shellmode.command must be one word of letters, digits, _ and - that starts with a letter, and no Windows device name, not "1pi". Shellmode uses "shellmode".',
			],
		});
		assert.deepEqual(resolveConfig({ command: "myagent" }, { command: "con" }).problems, [
			'Shellmode: shellmode.command must be one word of letters, digits, _ and - that starts with a letter, and no Windows device name, not "con". Shellmode uses "myagent".',
		]);
		assert.deepEqual(resolveConfig({}, { outputCap: { maxBytes: 0 } }).problems, [
			'Shellmode: shellmode.outputCap must be false, or an object with a positive whole maxBytes, maxLines or both, not {"maxBytes":0}. Shellmode uses {"maxBytes":32768,"maxLines":1000}.',
		]);
	});

	const WRONG: Record<string, readonly unknown[]> = {
		command: [42, "", "my agent", "COM1", null],
		declare: ["edit", [1], { edit: true }, null],
		outputCap: [true, 0, [], null, { maxBytes: -1 }, { maxLines: 1.5 }, { maxBytes: "10240" }, { maxbytes: 100 }],
	};
	for (const [key, values] of Object.entries(WRONG)) {
		test(`warns once and uses the default for a ${key} of the wrong shape`, () => {
			for (const value of values) {
				const { config, problems } = resolveConfig({}, { [key]: value });
				assert.deepEqual(config, DEFAULTS, JSON.stringify(value));
				assert.equal(problems.length, 1, JSON.stringify(value));
				assert.match(problems[0]!, new RegExp(`^Shellmode: shellmode\\.${key} must be `));
			}
		});
	}

	test("warns once for each key Shellmode does not have, and keeps the others", () => {
		assert.deepEqual(resolveConfig({}, { outputcap: false, command: "myagent", cmd: "x" }), {
			config: { ...DEFAULTS, command: "myagent" },
			problems: [
				"Shellmode: shellmode.outputcap is no setting of Shellmode, whose settings are command, declare, outputCap. Shellmode ignores it.",
				"Shellmode: shellmode.cmd is no setting of Shellmode, whose settings are command, declare, outputCap. Shellmode ignores it.",
			],
		});
	});

	test("warns once and uses the defaults when the setting is no object", () => {
		for (const raw of [42, "myagent", ["edit"], null, false]) {
			const { config, problems } = resolveConfig({ declare: ["edit"] }, raw);
			assert.deepEqual(config, { ...DEFAULTS, declare: ["edit"] }, JSON.stringify(raw));
			assert.deepEqual(problems, [`Shellmode: shellmode must be an object, not ${JSON.stringify(raw)}. Shellmode ignores it.`]);
		}
	});
});

describe("Pi's settings files", () => {
	let root: string;
	let cwd: string;
	let agentDir: string;
	const fromFiles = (projectTrusted: boolean) =>
		resolveConfig({}, (SettingsManager.create(cwd, agentDir, { projectTrusted }).getSettings() as { shellmode?: unknown }).shellmode);

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "shellmode-settings-"));
		cwd = join(root, "work");
		agentDir = join(root, "agent");
		await mkdir(join(cwd, ".pi"), { recursive: true });
		await mkdir(agentDir);
		await writeFile(join(agentDir, "settings.json"), JSON.stringify({ shellmode: { command: "globalcmd", outputCap: { maxLines: 10 } } }));
		await writeFile(join(cwd, ".pi", "settings.json"), JSON.stringify({ shellmode: { command: "projectcmd", outputCap: { maxBytes: 2000 } } }));
	});

	after(async () => {
		await rm(root, { recursive: true, force: true });
	});

	test("a trusted project's file wins over the global one, key by key", () => {
		assert.deepEqual(fromFiles(true), { config: { command: "projectcmd", declare: [], outputCap: { maxBytes: 2000, maxLines: 10 } }, problems: [] });
	});

	test("an untrusted project's file does nothing", () => {
		assert.deepEqual(fromFiles(false), { config: { command: "globalcmd", declare: [], outputCap: { maxBytes: 32_768, maxLines: 10 } }, problems: [] });
	});
});

describe("a session with the shellmode setting", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), probeTool], shellmode: { command: "myagent", declare: ["edit"], outputCap: false } });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("command names the command the model sees and runs", async () => {
		const { output, declared } = await testSession.bash('myagent tools probe --n 1; shellmode tools probe --n 1; echo "exit=$?"');
		assert.match(declared.get("bash")?.description ?? "", /In this shell, `myagent` runs Pi tools/);
		assert.match(output, /^\{"n":1\}\n[^]*exit=127\n$/);
	});

	test("declare keeps a tool declared", async () => {
		assert.deepEqual([...(await testSession.declarations()).keys()].sort(), ["bash", "edit"]);
	});

	test("outputCap: false sends long output whole", async () => {
		assert.equal((await testSession.bash("seq 1 1000")).output, THOUSAND);
	});
});

describe("a session with the shellmode setting and a factory option", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension({ command: "myagent" }), probeTool], shellmode: { command: "fromsettings", outputCap: false } });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("the factory's command wins, and the setting's outputCap still applies", async () => {
		const { output } = await testSession.bash('myagent tools probe --n 1; fromsettings tools probe --n 1; echo "exit=$?"');
		assert.match(output, /^\{"n":1\}\n[^]*exit=127\n$/);
		assert.equal((await testSession.bash("seq 1 1000")).output, THOUSAND);
	});
});

describe("a session with a shellmode setting of the wrong shape", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), probeTool], shellmode: { command: "1pi" } });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("warns at session start, and runs the tools as shellmode", async () => {
		const { notices, errors } = await recordUI(testSession.session);
		assert.deepEqual(errors, []);
		assert.deepEqual(notices, [
			'warning: Shellmode: shellmode.command must be one word of letters, digits, _ and - that starts with a letter, and no Windows device name, not "1pi". Shellmode uses "shellmode".',
		]);
		assert.equal((await testSession.bash("shellmode tools probe --n 1")).output, '{"n":1}\n');
	});
});
