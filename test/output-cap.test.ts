// The output cap: a shell call's text over the line or byte limit reaches the model as the first and last half of each
// budget, with one line between them that says how many lines are left out and where the full output is. Shellmode caps
// at 256 lines and 10,240 bytes unless told otherwise.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createBashToolDefinition, createPowerShellToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension, type ShellmodeOptions } from "../src/index.ts";
import { capOutput, DEFAULT_OUTPUT_CAP, describeCap, PI_LIMIT, type OutputCap } from "../src/output-cap.ts";
import { openSession, type TestSession } from "./session.ts";

/** The marker of a cut text, or of a cut view, whose lines are not the file's. */
const MARKER = /^\[\.\.\. (\d+) lines?(?: of the view)? omitted\. Full output(?:, with the JSON as printed)?: (.+)\]$/;

/** The lines before and after the text's one marker line, and what the marker says. */
function parseCapped(text: string): { head: string[]; tail: string[]; omitted: number; path: string; marker: string } {
	const lines = text.split("\n");
	const markers = lines.filter((line) => MARKER.test(line));
	assert.equal(markers.length, 1, `one marker line in:\n${text}`);
	const at = lines.indexOf(markers[0]!);
	const [, omitted, path] = MARKER.exec(markers[0]!)!;
	return { head: lines.slice(0, at), tail: lines.slice(at + 1), omitted: Number(omitted), path: path!, marker: markers[0]! };
}

/** `"<from>"` to `"<to>"`, as `seq` prints them. */
function numbers(from: number, to: number): string[] {
	return Array.from({ length: to - from + 1 }, (_, index) => String(from + index));
}

function text(result: { content: readonly ({ type: "text"; text: string } | { type: "image" })[] }): string {
	return result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** Runs `call` with a temp dir that does not exist, so no file can be saved there. */
async function withoutTempDir<T>(call: () => Promise<T>): Promise<T> {
	const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
	const missing = join(tmpdir(), "no-such-dir", "deeper");
	Object.assign(process.env, { TMPDIR: missing, TEMP: missing, TMP: missing });
	try {
		return await call();
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

describe("capOutput", () => {
	const cap: OutputCap = { maxLines: 10, maxBytes: 1000 };
	const run = (output: string, rest: { isError?: boolean; details?: { fullOutputPath?: string; fullOutputError?: string } } = {}) =>
		capOutput(async () => ({ content: [{ type: "text", text: output }], details: rest.details, structuredContent: { output }, isError: rest.isError }), cap, "bash");

	test("leaves text within both limits untouched", async () => {
		// Ten lines and 1,000 bytes, a newline after each line, as a shell prints them. Half of each budget could not
		// show its first line.
		const output = `${"x".repeat(603)}\n${`${"y".repeat(43)}\n`.repeat(9)}`;
		assert.equal(text(await run(output)), output);
	});

	test("leaves text whole when the two halves would show every line of it", async () => {
		// 1,002 bytes, but each 500-byte line fits one half.
		const output = `${"a".repeat(500)}\n${"b".repeat(500)}\n`;
		assert.equal(text(await run(output)), output);
	});

	test("leaves text whole when the two halves would both show the same blank line", async () => {
		// 1,001 bytes: each half fits its long line and the blank line between them.
		const output = `${"a".repeat(499)}\n\n${"b".repeat(499)}\n`;
		assert.equal(text(await run(output)), output);
	});

	test("over the line limit: the first and last 5 lines, and the 90 lines between them in a file", async () => {
		const output = `${numbers(1, 100).join("\n")}\n`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, numbers(1, 5));
		assert.deepEqual(capped.tail, numbers(96, 100));
		assert.equal(capped.omitted, 90);
		assert.equal(capped.marker, `[... 90 lines omitted. Full output: ${capped.path}]`);
		assert.ok(isAbsolute(capped.path) && !capped.path.includes("\\"), capped.path);
		assert.equal(await readFile(capped.path, "utf8"), output);
		// The marker names no word that would tell the model it is being measured.
		assert.doesNotMatch(capped.marker, /bench|\beval|grader|harness|\bscor(e|ing)\b|judge|rubric|candidate|arena|experiment/i);
	});

	test("over the byte limit: as many whole lines as fit in 500 bytes at each end", async () => {
		// Nine lines of 120 bytes: four lines and their newlines take 483 bytes, five would take 604.
		const lines = "abcdefghi".split("").map((letter) => letter.repeat(120));
		const output = `${lines.join("\n")}\n`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, lines.slice(0, 4));
		assert.deepEqual(capped.tail, lines.slice(5));
		assert.equal(capped.omitted, 1);
		assert.match(capped.marker, /^\[\.\.\. 1 line omitted\. /);
		assert.equal(await readFile(capped.path, "utf8"), output);
	});

	test("a line longer than the byte budget shows its last 500 bytes, and counts as omitted", async () => {
		const output = `${"a".repeat(1000)}${"z".repeat(500)}`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, []);
		assert.deepEqual(capped.tail, ["z".repeat(500)]);
		assert.equal(capped.omitted, 1);
	});

	test("keeps the error status, the exit code and the structured output", async () => {
		const output = `${numbers(1, 100).join("\n")}\n\n\nCommand exited with code 3`;
		const result = await run(output, { isError: true });
		assert.equal(result.isError, true);
		assert.deepEqual(result.structuredContent, { output });
		assert.equal(parseCapped(text(result)).tail.at(-1), "Command exited with code 3");
	});

	test("points at the file Pi saved when Pi truncated the output itself", async () => {
		const result = await run(`${numbers(1, 100).join("\n")}\n`, { details: { fullOutputPath: String.raw`C:\Temp\pi-bash-0123abcd.log` } });
		assert.equal(parseCapped(text(result)).path, "C:/Temp/pi-bash-0123abcd.log");
		assert.deepEqual(result.details, { fullOutputPath: String.raw`C:\Temp\pi-bash-0123abcd.log` });
	});

	test("caps a thrown error's message, and rethrows a short one as it is", async () => {
		const long = new Error(`${numbers(1, 100).join("\n")}\n\nCommand timed out after 1 seconds`);
		await assert.rejects(
			capOutput(async () => Promise.reject(long), cap, "bash"),
			(error: Error) => parseCapped(error.message).tail.at(-1) === "Command timed out after 1 seconds" && error !== long,
		);
		const short = new Error("Command aborted");
		await assert.rejects(capOutput(async () => Promise.reject(short), cap, "bash"), (error) => error === short);
	});

	test("rethrows an error Pi truncated as it is when Pi could not save the full output", async () => {
		const piTruncated = new Error(
			`${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Could not save the full output: ENOSPC: no space left on device]\n\nCommand aborted`,
		);
		await assert.rejects(capOutput(async () => Promise.reject(piTruncated), cap, "bash"), (error) => error === piTruncated);
	});

	test("leaves a result Pi truncated whole when Pi could not save the full output", async () => {
		const output = numbers(1001, 3000).join("\n");
		assert.equal(text(await run(output, { details: { fullOutputError: "ENOSPC: no space left on device" } })), output);
	});

	test("leaves the text whole when it cannot save the full output", async () => {
		const output = `${numbers(1, 100).join("\n")}\n`;
		assert.equal(text(await withoutTempDir(() => run(output))), output);
	});
});

describe("capOutput with a view", () => {
	const cap: OutputCap = { maxLines: 10, maxBytes: 1000 };
	/** A view that puts each comma-separated item on a line of its own, as a table puts each row. */
	const view = (output: string) => output.replaceAll(",", "\n");
	const run = (output: string, details?: { fullOutputPath?: string; fullOutputError?: string }) =>
		capOutput(async () => ({ content: [{ type: "text", text: output }], details }), cap, "bash", view);

	test("shows the view when it is within the cap", async () => {
		assert.equal(text(await run("a,b,c\n")), "a\nb\nc\n");
	});

	test("shows the text itself when only it is within the cap", async () => {
		const output = `${numbers(1, 30).join(",")}\n`;
		assert.equal(text(await run(output)), output);
		const message = `${output}\n\nCommand timed out after 1 seconds`;
		await assert.rejects(
			capOutput(async () => Promise.reject(new Error(message)), cap, "bash", view),
			(error: Error) => error.message === message,
		);
	});

	test("caps the view when both are over the cap, with a marker that counts the view's lines and names a file that holds the text itself", async () => {
		const output = `${numbers(1, 300).join(",")}\n`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, numbers(1, 5));
		assert.deepEqual(capped.tail, numbers(296, 300));
		assert.equal(capped.marker, `[... 290 lines of the view omitted. Full output, with the JSON as printed: ${capped.path}]`);
		assert.equal(await readFile(capped.path, "utf8"), output);
		const piSaved = parseCapped(text(await run(output, { fullOutputPath: "/tmp/pi-bash-0123abcd.log" })));
		assert.equal(piSaved.path, "/tmp/pi-bash-0123abcd.log");
	});

	test("shows the whole view when the cap is off, or when Pi truncated the output and could not save it", async () => {
		const output = `${numbers(1, 300).join(",")}\n`;
		const off = await capOutput(async () => ({ content: [{ type: "text", text: output }], details: undefined }), false, "bash", view);
		assert.equal(text(off), view(output));
		assert.equal(text(await run(output, { fullOutputError: "ENOSPC: no space left on device" })), view(output));
	});

	test("shows the whole view of a thrown error whose output Pi truncated and could not save", async () => {
		const message = `${numbers(1001, 3000).join(",")}\n\n[Showing lines 1001-3000 of 3000. Could not save the full output: ENOSPC: no space left on device]\n\nCommand aborted`;
		await assert.rejects(
			capOutput(async () => Promise.reject(new Error(message)), cap, "bash", view),
			(error: Error) => error.message === view(message),
		);
	});

	test("shows the whole view when both are over the cap and it cannot save the full output", async () => {
		const output = `${numbers(1, 300).join(",")}\n`;
		assert.equal(text(await withoutTempDir(() => run(output))), view(output));
	});

	test("holds a view of more lines than Pi keeps to the cap's own line limit, not to Pi's", async () => {
		// One line of text, which Pi keeps whole, with a view of more lines than Pi's 2,000.
		const loose: OutputCap = { maxLines: 5000, maxBytes: 20_480 };
		const output = `${numbers(1, 2100).join(",")}\n`;
		const result = await capOutput(async () => ({ content: [{ type: "text", text: output }], details: undefined }), loose, "bash", view);
		assert.equal(text(result), view(output));
	});
});

describe("the default cap through bash", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension()], tools: ["bash", "edit", "write"] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("leaves output within both limits untouched", async () => {
		const { output, isError } = await testSession.bash("seq 1 256");
		assert.equal(isError, false, output);
		assert.equal(output, `${numbers(1, 256).join("\n")}\n`);
	});

	test("over the line limit: the first and last 128 lines, the count between them, and the full output in a file", async () => {
		const { output, isError } = await testSession.bash("seq 1 1000");
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		assert.deepEqual(capped.head, numbers(1, 128));
		assert.deepEqual(capped.tail, numbers(873, 1000));
		assert.equal(capped.omitted, 744);
		assert.ok(isAbsolute(capped.path) && !capped.path.includes("\\"), capped.path);
		assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 1000).join("\n")}\n`);
	});

	test("over the byte limit: as many 100-byte lines as fit in 5,120 bytes at each end", async () => {
		const { output, isError } = await testSession.bash(`for i in $(seq 1 200); do printf '%099d\\n' "$i"; done`);
		assert.equal(isError, false, output);
		const lines = numbers(1, 200).map((number) => number.padStart(99, "0"));
		const capped = parseCapped(output);
		assert.deepEqual(capped.head, lines.slice(0, 51));
		assert.deepEqual(capped.tail, lines.slice(149));
		assert.equal(capped.omitted, 98);
		assert.equal(await readFile(capped.path, "utf8"), `${lines.join("\n")}\n`);
	});

	test("a failing command stays an error with its exit code", async () => {
		const { output, isError } = await testSession.bash("seq 1 1000; exit 3");
		assert.equal(isError, true, output);
		const capped = parseCapped(output);
		assert.equal(capped.tail.at(-1), "Command exited with code 3");
		assert.match(await readFile(capped.path, "utf8"), /^1\n2\n[^]*\n1000\n[^]*Command exited with code 3$/);
	});

	test("when Pi truncated the output, the marker points at the file Pi saved", async () => {
		const { output, isError } = await testSession.bash("seq 1 3000");
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		// Pi shows the last 2,000 lines and names its file in a last line of its own.
		assert.deepEqual(capped.head, numbers(1001, 1128));
		const piFile = /^\[Showing lines 1001-3000 of 3000\. Full output: (.+)\]$/.exec(capped.tail.at(-1) ?? "")?.[1];
		assert.ok(piFile, output);
		assert.equal(capped.path, piFile.replaceAll("\\", "/"));
		assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 3000).join("\n")}\n`);
	});

	test("when Pi truncated the output of a command that timed out, the marker points at the file Pi saved", async () => {
		const { output, isError } = await testSession.call("bash", { command: "seq 1 3000; sleep 60", timeout: 3 });
		assert.equal(isError, true, output);
		const capped = parseCapped(output);
		assert.match(capped.tail.at(-3) ?? "", /^\[Showing lines 1001-3000 of 3000\. Full output: /, output);
		assert.equal(capped.tail.at(-1), "Command timed out after 3 seconds");
		assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 3000).join("\n")}\n`);
	});
});

describe("outputCap: false", () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension({ outputCap: false })], tools: ["bash", "edit", "write"] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("long output reaches the model whole", async () => {
		const { output, isError } = await testSession.bash("seq 1 1000");
		assert.equal(isError, false, output);
		assert.equal(output, `${numbers(1, 1000).join("\n")}\n`);
	});
});

describe("the default cap through powershell", { skip: process.platform !== "win32" && "the powershell tool is Windows only" }, () => {
	let testSession: TestSession;
	const powershell = (command: string) => testSession.run("powershell", command);
	const withoutCr = (lines: readonly string[]) => lines.map((line) => line.replace(/\r$/, ""));

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension()], tools: ["+powershell", "-bash"] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("over the line limit: the first and last 128 lines, the count between them, and the full output in a file", async () => {
		const { output, isError } = await powershell("1..1000");
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		assert.deepEqual(withoutCr(capped.head), numbers(1, 128));
		assert.deepEqual(withoutCr(capped.tail), numbers(873, 1000));
		assert.equal(capped.omitted, 744);
		assert.ok(isAbsolute(capped.path) && !capped.path.includes("\\"), capped.path);
		assert.deepEqual(withoutCr((await readFile(capped.path, "utf8")).trimEnd().split("\n")), numbers(1, 1000));
	});

	test("a failing command stays an error with its exit code", async () => {
		const { output, isError } = await powershell("1..1000; exit 3");
		assert.equal(isError, true, output);
		assert.match(parseCapped(output).tail.join("\n"), /exited with code 3$/);
	});

	test("leaves output within both limits untouched", async () => {
		const { output, isError } = await powershell("1..256");
		assert.equal(isError, false, output);
		assert.deepEqual(withoutCr(output.trimEnd().split("\n")), numbers(1, 256));
		assert.doesNotMatch(output, /omitted/);
	});
});

describe("the shell description", () => {
	const capped = (lines: number, size: string) =>
		`Output over ${lines} lines or ${size} keeps only its start and end (of the last 2000 lines or 50KB) and names a temp file with the full output.`;

	async function bashDescription(options: ShellmodeOptions, ...extensions: ((api: ExtensionAPI) => void)[]): Promise<string> {
		const testSession = await openSession({ extensionFactories: [createShellmodeExtension(options), ...extensions] });
		try {
			return (await testSession.declarations()).get("bash")?.description ?? "";
		} finally {
			await testSession.dispose();
		}
	}

	test("Pi's shell tools still state the limit the cap rewrites", () => {
		assert.ok(createBashToolDefinition(process.cwd()).description.includes(PI_LIMIT));
		assert.ok(createPowerShellToolDefinition(process.cwd()).description.includes(PI_LIMIT));
	});

	test("states the default cap in place of Pi's limit when the command lists tools", async () => {
		const probe = (api: ExtensionAPI) =>
			api.registerTool({
				name: "probe",
				label: "probe",
				description: "Probe something.",
				parameters: Type.Object({}),
				execute: async () => ({ content: [{ type: "text", text: "probed" }], details: undefined }),
			});
		const description = await bashDescription({}, probe);
		assert.match(description, /\n\nIn this shell, `shellmode` runs Pi tools/);
		assert.ok(description.includes(` ${capped(256, "10KB")} `), description);
		assert.ok(!description.includes(PI_LIMIT), description);
	});

	test("states the default cap when the command has nothing to call", async () => {
		const description = await bashDescription({});
		assert.equal(description, createBashToolDefinition(process.cwd()).description.replace(PI_LIMIT, capped(256, "10KB")));
	});

	test("states a custom cap in its own values", async () => {
		const description = await bashDescription({ outputCap: { maxLines: 40, maxBytes: 3000 } });
		assert.ok(description.includes(capped(40, "3000 bytes")), description);
	});

	test("states Pi's limit where the cap's is looser, because Pi cuts first", async () => {
		const description = await bashDescription({ outputCap: { maxLines: 5000, maxBytes: 20_480 } });
		assert.ok(description.includes(capped(2000, "20KB")), description);
		const bytes = await bashDescription({ outputCap: { maxLines: 100, maxBytes: 102_400 } });
		assert.ok(bytes.includes(capped(100, "50KB")), bytes);
	});

	test("leaves a description that words the limit otherwise", () => {
		assert.equal(describeCap("Runs a command.", DEFAULT_OUTPUT_CAP), "Runs a command.");
	});

	test("keeps Pi's limit with a cap no tighter than Pi's", async () => {
		const pis = createBashToolDefinition(process.cwd()).description;
		assert.equal(await bashDescription({ outputCap: { maxLines: 5000, maxBytes: 1_048_576 } }), pis);
	});

	test("keeps Pi's limit with the cap off", async () => {
		assert.equal(await bashDescription({ outputCap: false }), createBashToolDefinition(process.cwd()).description);
	});
});
