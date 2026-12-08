// The output cap: a shell call's text over the line or byte limit reaches the model as the first and last half of each
// budget, with one line between them that says what is left out and where the full output is. Shellmode caps at 1,000
// lines and 32,768 bytes unless told otherwise.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createShellmodeExtension } from "../src/index.ts";
import { capOutput, type OutputCap } from "../src/output-cap.ts";
import { openSession, type TestSession } from "./session.ts";

const MARKER = /^\[\.\.\. (.+)\. Full output: (.+)\]$/;

/** The lines before and after the text's one marker line, what the marker says is left out, and the file it names. */
function parseCapped(text: string): { head: string[]; tail: string[]; says: string; path: string; marker: string } {
	const lines = text.split("\n");
	const markers = lines.filter((line) => MARKER.test(line));
	assert.equal(markers.length, 1, `one marker line in:\n${text}`);
	const at = lines.indexOf(markers[0]!);
	const [, says, path] = MARKER.exec(markers[0]!)!;
	return { head: lines.slice(0, at), tail: lines.slice(at + 1), says: says!, path: path!, marker: markers[0]! };
}

/** `"<from>"` to `"<to>"`, as `seq` prints them. */
function numbers(from: number, to: number): string[] {
	return Array.from({ length: to - from + 1 }, (_, index) => String(from + index));
}

function text(result: { content: readonly ({ type: "text"; text: string } | { type: "image" })[] }): string {
	return result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** `details` as Pi's shell tools give them once they cut the output: Pi's file, or why Pi could not save one. */
function piCut(file: { fullOutputPath: string } | { fullOutputError: string }) {
	const truncation = {
		content: "",
		truncated: true,
		truncatedBy: "lines" as const,
		totalLines: 3000,
		totalBytes: 13_893,
		outputLines: 2000,
		outputBytes: 9_000,
		lastLinePartial: false,
		firstLineExceedsLimit: false,
		maxLines: 2000,
		maxBytes: 51_200,
	};
	return { truncation, ...file };
}

describe("capOutput", () => {
	const cap: OutputCap = { maxLines: 10, maxBytes: 1000 };
	const run = (output: string, rest: { isError?: boolean; details?: ReturnType<typeof piCut> | { fullOutputPath?: string; fullOutputError?: string } } = {}) =>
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

	test("leaves text whole when the two halves cut the same line and together show all of it", async () => {
		// 1,001 bytes: the first 500 bytes of the one line and its last 500 are all of it.
		const output = `${"x".repeat(1000)}\n`;
		assert.equal(text(await run(output)), output);
	});

	test("over the line limit: the first and last 5 lines, and the 90 lines between them in a file", async () => {
		const output = `${numbers(1, 100).join("\n")}\n`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, numbers(1, 5));
		assert.deepEqual(capped.tail, numbers(96, 100));
		assert.equal(capped.says, "90 lines omitted");
		assert.ok(isAbsolute(capped.path) && !capped.path.includes("\\"), capped.path);
		assert.equal(await readFile(capped.path, "utf8"), output);
		// The marker names no word that would tell the model it is being measured.
		assert.doesNotMatch(capped.marker, /bench|\beval|grader|harness|\bscor(e|ing)\b|judge|rubric|candidate|arena|experiment/i);
	});

	test("says 1 line when one line is left out", async () => {
		const capped = parseCapped(text(await run(`${numbers(1, 11).join("\n")}\n`)));
		assert.deepEqual(capped.head, numbers(1, 5));
		assert.deepEqual(capped.tail, numbers(7, 11));
		assert.equal(capped.says, "1 line omitted");
	});

	test("over the byte limit, each half shows the whole lines that fit its 500 bytes, and leaves out a short line that does not fit", async () => {
		// Twelve lines of 120 bytes: four lines and their newlines take 483 bytes, which leaves 16 after one more newline.
		const lines = "abcdefghijkl".split("").map((letter) => letter.repeat(120));
		const output = `${lines.join("\n")}\n`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, lines.slice(0, 4));
		assert.deepEqual(capped.tail, lines.slice(8));
		assert.equal(capped.says, "4 lines omitted");
		assert.equal(await readFile(capped.path, "utf8"), output);
	});

	test("a line that does not fit what is left shows in part when it is over 512 bytes, or when its half shows nothing else", async () => {
		// After "x" and "y", 498 bytes are left: a 512-byte line is left out, and a 513-byte one shows its end.
		const long = parseCapped(text(await run(`x\n${"a".repeat(512)}\n${"b".repeat(513)}\ny\n`)));
		assert.deepEqual(long.head, ["x"]);
		assert.deepEqual(long.tail, ["b".repeat(498), "y"]);
		assert.equal(long.says, "1 line and the start of the line below omitted");
		// 505 bytes is more than a half's 500, and each half has only that line to show.
		const first = parseCapped(text(await run(`${"a".repeat(505)}\n${"b".repeat(505)}\n`)));
		assert.deepEqual(first.head, ["a".repeat(500)]);
		assert.deepEqual(first.tail, ["b".repeat(500)]);
		assert.equal(first.says, "the rest of the line above and the start of the line below omitted");
	});

	test("a limit of 1 line or 1 byte leaves the head empty, the tail within it, and the marker right", async () => {
		const capWith = async (limits: OutputCap, output: string) =>
			parseCapped(text(await capOutput(async () => ({ content: [{ type: "text", text: output }], details: undefined }), limits, "bash")));
		const line = await capWith({ maxLines: 1, maxBytes: 1000 }, "abc\ndef\nghi\n");
		assert.deepEqual([line.head, line.tail, line.says], [[], ["ghi"], "2 lines omitted"]);
		for (const limits of [{ maxLines: 1000, maxBytes: 1 }, { maxLines: 1, maxBytes: 1 }]) {
			const byte = await capWith(limits, "abc\ndef\n");
			assert.deepEqual([byte.head, byte.tail, byte.says], [[], ["f"], "1 line and the start of the line below omitted"], JSON.stringify(limits));
		}
	});

	test("the marker names only the line next to it that a half cuts: the rest of the line above, or the start of the line below", async () => {
		// A 499-byte line and its newline leave the other line's half no byte.
		const above = parseCapped(text(await run(`${"a".repeat(600)}\n${"b".repeat(499)}`)));
		assert.deepEqual(above.head, ["a".repeat(500)]);
		assert.deepEqual(above.tail, ["b".repeat(499)]);
		assert.equal(above.says, "the rest of the line above omitted");
		const below = parseCapped(text(await run(`${"a".repeat(499)}\n${"b".repeat(600)}`)));
		assert.deepEqual(below.head, ["a".repeat(499)]);
		assert.deepEqual(below.tail, ["b".repeat(500)]);
		assert.equal(below.says, "the start of the line below omitted");
	});

	test("a long JSON line between short lines shows its start above the marker and its end below it, which the marker says are one line", async () => {
		const json = JSON.stringify({ rows: Array.from({ length: 40 }, (_, id) => ({ id, email: `user${id}@example.com` })) });
		const output = `Found 40 rows.\n${json}\nDone.\n`;
		const capped = parseCapped(text(await run(output)));
		// Each half's 500 bytes, less its short line and the newline after or before it.
		assert.deepEqual(capped.head, ["Found 40 rows.", json.slice(0, 500 - "Found 40 rows.\n".length)]);
		assert.deepEqual(capped.tail, [json.slice(-(500 - "\nDone.".length)), "Done."]);
		assert.equal(capped.says, "the middle of the line above omitted. The line below is its end");
		assert.equal(await readFile(capped.path, "utf8"), output);
	});

	test("a single line longer than the whole cap, with no newline, shows its first and last 500 bytes as the start and end of one line", async () => {
		const output = `${"a".repeat(1000)}${"z".repeat(1000)}`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, ["a".repeat(500)]);
		assert.deepEqual(capped.tail, ["z".repeat(500)]);
		assert.equal(capped.says, "the middle of the line above omitted. The line below is its end");
	});

	test("cuts a line between characters, never inside a multi-byte character or a surrogate pair", async () => {
		// 3-byte characters: 166 fit in 500 bytes, with 2 bytes left that a 167th would overrun.
		const korean = parseCapped(text(await run("한".repeat(400))));
		assert.deepEqual(korean.head, ["한".repeat(166)]);
		assert.deepEqual(korean.tail, ["한".repeat(166)]);
		// 4-byte characters, each a surrogate pair: after "a", 124 fit at the head, and 125 at the tail.
		const emoji = parseCapped(text(await run(`a${"😀".repeat(300)}`)));
		assert.deepEqual(emoji.head, [`a${"😀".repeat(124)}`]);
		assert.deepEqual(emoji.tail, ["😀".repeat(125)]);
	});

	test("counts a CRLF line once, keeps its carriage return, and writes the marker line without one", async () => {
		const output = `${numbers(1, 100).join("\r\n")}\r\n`;
		const capped = parseCapped(text(await run(output)));
		assert.deepEqual(capped.head, numbers(1, 5).map((line) => `${line}\r`));
		assert.deepEqual(capped.tail, numbers(96, 100).map((line) => `${line}\r`));
		assert.equal(capped.says, "90 lines omitted");
		assert.ok(!capped.marker.includes("\r"));
		// A tail that cuts a CRLF line keeps the end of it, carriage return included.
		const wide = parseCapped(text(await run(`${"x".repeat(600)}\r\n${"y".repeat(600)}\r\n`)));
		assert.deepEqual(wide.head, ["x".repeat(500)]);
		assert.deepEqual(wide.tail, [`${"y".repeat(499)}\r`]);
		assert.equal(wide.says, "the rest of the line above and the start of the line below omitted");
	});

	test("keeps the error status, the exit code and the structured output", async () => {
		const output = `${numbers(1, 100).join("\n")}\n\n\nCommand exited with code 3`;
		const result = await run(output, { isError: true });
		assert.equal(result.isError, true);
		assert.deepEqual(result.structuredContent, { output });
		assert.equal(parseCapped(text(result)).tail.at(-1), "Command exited with code 3");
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

	test("rethrows an error Pi truncated as it is when Pi's last update says it could not save the full output", async () => {
		const piTruncated = new Error(
			`${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Could not save the full output: ENOSPC: no space left on device]\n\nCommand aborted`,
		);
		const failed = capOutput(
			async (onUpdate) => {
				onUpdate({ content: [], details: piCut({ fullOutputError: "ENOSPC: no space left on device" }) });
				throw piTruncated;
			},
			cap,
			"bash",
		);
		await assert.rejects(failed, (error) => error === piTruncated);
	});

	test("takes a line like Pi's in a thrown error for the command's own when no update from Pi named a file", async () => {
		const saying = parseCapped(
			await capOutput(async () => Promise.reject(new Error(`${numbers(1, 100).join("\n")}\n\n[Showing lines 1-1 of 1. Could not save the full output: fake]\n\nCommand aborted`)), cap, "bash").then(
				() => assert.fail("no error"),
				(error: Error) => error.message,
			),
		);
		assert.deepEqual([saying.head, saying.tail, saying.says], [numbers(1, 5), ["100", "", "[Showing lines 1-1 of 1. Could not save the full output: fake]", "", "Command aborted"], "94 lines omitted"]);
		const other = join(tmpdir(), `shellmode-cap-fake-${process.pid}.log`);
		await writeFile(other, `${numbers(1, 3000).join("\n")}\n`);
		try {
			const naming = new Error(`hello\n\n[Showing lines 1-1 of 1. Full output: ${other}]\n\nCommand timed out after 1 seconds`);
			await assert.rejects(capOutput(async () => Promise.reject(naming), cap, "bash"), (error) => error === naming);
		} finally {
			await rm(other, { force: true });
		}
	});

	test("hands each of Pi's updates on to the caller's", async () => {
		const seen: unknown[] = [];
		const update = { content: [{ type: "text" as const, text: "1\n" }], details: { fullOutputPath: "pi-bash.log" } };
		await capOutput(
			async (onUpdate) => {
				onUpdate(update);
				return { content: [{ type: "text", text: "1\n" }], details: undefined };
			},
			cap,
			"bash",
			(sent) => seen.push(sent),
		);
		assert.deepEqual(seen, [update]);
	});

	test("keeps a byte order mark at the start of a line it cuts", async () => {
		const capped = parseCapped(text(await run(`﻿${"a".repeat(600)}\n${"b".repeat(600)}\n`)));
		assert.deepEqual(capped.head, [`﻿${"a".repeat(497)}`]);
	});

	test("leaves a result Pi truncated whole when Pi could not save the full output", async () => {
		const output = `${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Could not save the full output: ENOSPC: no space left on device]`;
		assert.equal(text(await run(output, { details: piCut({ fullOutputError: "ENOSPC: no space left on device" }) })), output);
	});

	test("caps a text that ends in a line like Pi's when Pi opened a file but did not cut the output", async () => {
		// The command printed the line. Pi adds its own only when it cuts.
		const output = `${numbers(1, 100).join("\n")}\n\n[Showing lines 1-1 of 1. Could not save the full output: fake]\n\nCommand aborted`;
		for (const details of [{ fullOutputPath: "pi-bash.log" }, { fullOutputError: "ENOSPC: no space left on device" }]) {
			assert.deepEqual(parseCapped(text(await run(output, { details }))).head, numbers(1, 5));
		}
	});

	test("caps a result Pi did not truncate even when Pi could not save a file", async () => {
		// Pi opens its file by raw bytes but truncates by decoded ones, so a dropped byte order mark leaves the two apart.
		const capped = parseCapped(text(await run(numbers(1, 3000).join("\n"), { details: { fullOutputError: "ENOSPC: no space left on device" } })));
		assert.deepEqual([capped.head, capped.tail, capped.says], [numbers(1, 5), numbers(2996, 3000), "2990 lines omitted"]);
	});

	test("leaves the text whole when it cannot save the full output", async () => {
		const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
		const missing = join(tmpdir(), "no-such-dir", "deeper");
		Object.assign(process.env, { TMPDIR: missing, TEMP: missing, TMP: missing });
		try {
			const output = `${numbers(1, 100).join("\n")}\n`;
			assert.equal(text(await run(output)), output);
		} finally {
			for (const [key, value] of Object.entries(saved)) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	});
});

describe("capOutput after Pi kept only the end of the output", () => {
	const cap: OutputCap = { maxLines: 10, maxBytes: 1000 };
	const json = JSON.stringify({ rows: Array.from({ length: 40 }, (_, id) => ({ id, email: `user${id}@example.com` })) });
	let dir: string;
	let files = 0;

	before(async () => {
		dir = await mkdtemp(join(tmpdir(), "shellmode-cap-"));
	});

	after(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	/** Writes `output` as Pi saves the full output, and returns the file's path. */
	async function piFile(output: string | Buffer): Promise<string> {
		const path = join(dir, `pi-bash-${++files}.log`);
		await writeFile(path, output);
		return path;
	}

	/** A result whose `details` say Pi saved the output to `path`. */
	const run = (piText: string, path: string, isError?: boolean, limits = cap) =>
		capOutput(async () => ({ content: [{ type: "text", text: piText }], details: piCut({ fullOutputPath: path }), isError }), limits, "bash");

	/** The message of an error thrown after Pi's last update said Pi saved the output to `path`, as on a timeout. */
	const thrown = (message: string, path: string) =>
		capOutput(
			async (onUpdate) => {
				onUpdate({ content: [], details: piCut({ fullOutputPath: path }) });
				throw new Error(message);
			},
			cap,
			"bash",
		).then(
			() => assert.fail("no error"),
			(error: Error) => error.message,
		);

	test("the head and tail come from the file Pi saved, and the marker line names it in place of Pi's line", async () => {
		const path = await piFile(`${numbers(1, 3000).join("\n")}\n`);
		const capped = parseCapped(text(await run(`${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Full output: ${path}]`, path)));
		assert.deepEqual(capped.head, numbers(1, 5));
		assert.deepEqual(capped.tail, numbers(2996, 3000));
		assert.equal(capped.says, "2990 lines omitted");
		assert.equal(capped.path, path.replaceAll("\\", "/"));
	});

	test("a failed call and a thrown error keep their status line below the tail", async () => {
		const path = await piFile(`${numbers(1, 3000).join("\n")}\n`);
		const piText = `${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Full output: ${path}]`;
		const failed = await run(`${piText}\n\nCommand exited with code 3`, path, true);
		assert.equal(failed.isError, true);
		assert.deepEqual(parseCapped(text(failed)).tail, [...numbers(2996, 3000), "", "Command exited with code 3"]);
		const timedOut = parseCapped(await thrown(`${piText}\n\nCommand timed out after 3 seconds`, path));
		assert.deepEqual([timedOut.head, timedOut.tail, timedOut.says], [numbers(1, 5), [...numbers(2996, 3000), "", "Command timed out after 3 seconds"], "2990 lines omitted"]);
	});

	test("a line like Pi's that the command printed just before Pi's own neither names another file nor turns the cap off", async () => {
		const other = await piFile(`${numbers(1, 3000).map((number) => `other ${number}`).join("\n")}\n`);
		for (const fake of [`[Showing lines 1-1 of 1. Full output: ${other}]`, "[Showing lines 1-1 of 1. Could not save the full output: fake]"]) {
			const path = await piFile(`${numbers(1, 3000).join("\n")}\n\n${fake}`);
			const piText = `${numbers(1003, 3000).join("\n")}\n\n${fake}\n\n[Showing lines 1003-3002 of 3002. Full output: ${path}]`;
			for (const capped of [parseCapped(text(await run(piText, path))), parseCapped(await thrown(`${piText}\n\nCommand aborted`, path))]) {
				assert.deepEqual(capped.head, numbers(1, 5), fake);
				assert.deepEqual(capped.tail.slice(0, 5), ["2998", "2999", "3000", "", fake]);
				assert.equal(capped.says, "2992 lines omitted");
				assert.equal(capped.path, path.replaceAll("\\", "/"));
			}
		}
	});

	test("takes the line count from Pi's line when what Pi kept ends in a newline, as it does once Pi drops over 200 KiB", async () => {
		const long = "a".repeat(250_000);
		const done = await piFile(`${long}\nDone.\n`);
		const one = parseCapped(text(await run(`Done.\n\n\n[Showing lines 2-2 of 2 (50.0KB limit). Full output: ${done}]`, done)));
		assert.deepEqual([one.head, one.tail], [["a".repeat(500)], ["a".repeat(494), "Done."]]);
		assert.equal(one.says, "the middle of the line above omitted. The line below is its end");
		const lines = await piFile(`${long}\n${numbers(2, 12).join("\n")}\n`);
		const many = parseCapped(text(await run(`${numbers(2, 12).join("\n")}\n\n\n[Showing lines 2-12 of 12 (50.0KB limit). Full output: ${lines}]`, lines)));
		assert.deepEqual([many.head, many.tail], [["a".repeat(500)], numbers(8, 12)]);
		assert.equal(many.says, "the rest of the line above and 6 lines omitted");
	});

	test("a byte limit over Pi's 50 KiB leaves Pi's file whole when the two halves would show every line of it", async () => {
		const wide: OutputCap = { maxBytes: 60_000, maxLines: 3_000 };
		const twoLines = `${"a".repeat(30_000)}\n${"b".repeat(30_000)}\n`;
		const two = await piFile(twoLines);
		assert.equal(text(await run(`${"b".repeat(30_000)}\n\n[Showing lines 2-2 of 2 (50.0KB limit). Full output: ${two}]`, two, false, wide)), twoLines);
		const blankBetween = `${"a".repeat(29_999)}\n\n${"b".repeat(29_999)}\n`;
		const blank = await piFile(blankBetween);
		assert.equal(text(await run(`\n${"b".repeat(29_999)}\n\n[Showing lines 2-3 of 3 (50.0KB limit). Full output: ${blank}]`, blank, false, wide)), blankBetween);
	});

	test("rethrows an error as it is when Pi's last update named a file but Pi could not save it after all", async () => {
		// Pi learns that saving failed only as it closes the file, after its last update.
		const message = `${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Could not save the full output: ENOSPC: no space left on device]\n\nCommand timed out after 1 seconds`;
		assert.equal(await thrown(message, join(dir, "pi-bash-unsaved.log")), message);
	});

	test("a read of Pi's file that starts inside bytes that are not UTF-8 still shows the end of their line", async () => {
		const path = await piFile(Buffer.concat([Buffer.from(`${numbers(1, 99).map((number) => `line ${number}`).join("\n")}\n`), Buffer.alloc(2000, 0x80), Buffer.from("\ntail\n")]));
		const capped = parseCapped(text(await run(`tail\n\n[Showing lines 101-101 of 101. Full output: ${path}]`, path)));
		assert.equal(capped.says, "94 lines and the start of the line below omitted");
		assert.equal(capped.tail.length, 2);
		assert.match(capped.tail[0]!, /^�{100,}$/);
		assert.equal(capped.tail[1], "tail");
	});

	test("a read of Pi's file that ends or starts inside a character shows whole characters", async () => {
		// 3-byte characters: the 1,016 bytes read from each end cut one at both ends.
		const path = await piFile(`${"한".repeat(20_000)}\n`);
		const capped = parseCapped(text(await run(`${"한".repeat(17_066)}\n\n[Showing last 50.0KB of line 1 (line is 0B). Full output: ${path}]`, path)));
		assert.deepEqual([capped.head, capped.tail], [["한".repeat(166)], ["한".repeat(166)]]);
		assert.equal(capped.says, "the middle of the line above omitted. The line below is its end");
	});

	test("keeps the byte order mark Pi's file starts with", async () => {
		const path = await piFile(`﻿${numbers(1, 3000).join("\n")}\n`);
		const capped = parseCapped(text(await run(`${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Full output: ${path}]`, path)));
		assert.deepEqual(capped.head, ["﻿1", ...numbers(2, 5)]);
	});

	test("a long line of which Pi kept nothing or only the end shows its start above the marker and its end below it", async () => {
		const done = await piFile(`${json}\nDone.\n`);
		const beforeDone = parseCapped(text(await run(`Done.\n\n[Showing lines 2-2 of 2 (50.0KB limit). Full output: ${done}]`, done)));
		assert.deepEqual(beforeDone.head, [json.slice(0, 500)]);
		assert.deepEqual(beforeDone.tail, [json.slice(-(500 - "\nDone.".length)), "Done."]);
		assert.equal(beforeDone.says, "the middle of the line above omitted. The line below is its end");
		// Pi names the line it kept the end of, and keeps the blank line after it too.
		const blank = await piFile(`${json}\n\n`);
		const last = parseCapped(text(await run(`${json.slice(-100)}\n\n\n[Showing last 100B of line 1 (line is 1.3KB). Full output: ${blank}]`, blank)));
		assert.deepEqual(last.head, [json.slice(0, 500)]);
		assert.deepEqual(last.tail, [json.slice(-499), ""]);
		assert.equal(last.says, "the middle of the line above omitted. The line below is its end");
	});

	test("a file within the byte limit gives the model all of its lines that the line limit allows", async () => {
		const path = await piFile(`${numbers(1, 30).join("\n")}\n`);
		const capped = parseCapped(text(await run(`${numbers(11, 30).join("\n")}\n\n[Showing lines 11-30 of 30. Full output: ${path}]`, path)));
		assert.deepEqual([capped.head, capped.tail, capped.says], [numbers(1, 5), numbers(26, 30), "20 lines omitted"]);
		const whole = await piFile(`${numbers(1, 8).join("\n")}\n`);
		const failed = await run(`${numbers(4, 8).join("\n")}\n\n[Showing lines 4-8 of 8. Full output: ${whole}]\n\nCommand exited with code 1`, whole, true);
		assert.equal(text(failed), `${numbers(1, 8).join("\n")}\n\n\nCommand exited with code 1`);
	});

	test("leaves Pi's text whole when Pi's file is gone", async () => {
		const piText = `${numbers(1001, 3000).join("\n")}\n\n[Showing lines 1001-3000 of 3000. Full output: ${join(dir, "gone.log")}]`;
		assert.equal(text(await run(piText, join(dir, "gone.log"))), piText);
	});

	test("a command that prints Pi's line itself gets its output as it is", async () => {
		const path = await piFile(`${numbers(1, 3000).join("\n")}\n`);
		const output = `done\n\n[Showing lines 1-2 of 2. Full output: ${path}]`;
		assert.equal(text(await capOutput(async () => ({ content: [{ type: "text", text: output }], details: undefined }), cap, "bash")), output);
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
		const { output, isError } = await testSession.bash("seq 1 1000");
		assert.equal(isError, false, output);
		assert.equal(output, `${numbers(1, 1000).join("\n")}\n`);
	});

	test("over the line limit: the first and last 500 lines, the count between them, and the full output in a file", async () => {
		const { output, isError } = await testSession.bash("seq 1 1500");
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		assert.deepEqual(capped.head, numbers(1, 500));
		assert.deepEqual(capped.tail, numbers(1001, 1500));
		assert.equal(capped.says, "500 lines omitted");
		assert.ok(isAbsolute(capped.path) && !capped.path.includes("\\"), capped.path);
		assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 1500).join("\n")}\n`);
	});

	test("over the byte limit: as many 100-byte lines as fit in 16,384 bytes at each end, and the count between them", async () => {
		const { output, isError } = await testSession.bash(`for i in $(seq 1 400); do printf '%099d\\n' "$i"; done`);
		assert.equal(isError, false, output);
		const lines = numbers(1, 400).map((number) => number.padStart(99, "0"));
		const capped = parseCapped(output);
		// 163 lines and the newlines between them take 16,299 bytes, and one more newline leaves 84, too few for a line.
		assert.deepEqual(capped.head, lines.slice(0, 163));
		assert.deepEqual(capped.tail, lines.slice(237));
		assert.equal(capped.says, "74 lines omitted");
		assert.equal(await readFile(capped.path, "utf8"), `${lines.join("\n")}\n`);
	});

	test("a failing command stays an error with its exit code", async () => {
		const { output, isError } = await testSession.bash("seq 1 1500; exit 3");
		assert.equal(isError, true, output);
		const capped = parseCapped(output);
		assert.equal(capped.tail.at(-1), "Command exited with code 3");
		assert.match(await readFile(capped.path, "utf8"), /^1\n2\n[^]*\n1500\n[^]*Command exited with code 3$/);
	});

	test("when Pi kept only the last 2,000 lines, the head and tail come from the file Pi saved, which the marker names in place of Pi's line", async () => {
		const { id, output, isError } = await testSession.bash("seq 1 3000");
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		assert.deepEqual(capped.head, numbers(1, 500));
		assert.deepEqual(capped.tail, numbers(2501, 3000));
		assert.equal(capped.says, "2000 lines omitted");
		const message = testSession.session.messages.find((message) => message.role === "toolResult" && message.toolCallId === id);
		const piFile = message?.role === "toolResult" ? (message.details as { fullOutputPath?: string } | undefined)?.fullOutputPath : undefined;
		assert.ok(piFile, "Pi saved no file");
		assert.equal(capped.path, piFile.replaceAll("\\", "/"));
		assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 3000).join("\n")}\n`);
	});

	test("when Pi kept only the end of the output of a command that timed out, the head and tail come from the file Pi saved", async () => {
		const { output, isError } = await testSession.call("bash", { command: "seq 1 3000; sleep 60", timeout: 3 });
		assert.equal(isError, true, output);
		const capped = parseCapped(output);
		assert.deepEqual(capped.head, numbers(1, 500));
		assert.deepEqual(capped.tail, [...numbers(2501, 3000), "", "Command timed out after 3 seconds"]);
		assert.equal(capped.says, "2000 lines omitted");
		assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 3000).join("\n")}\n`);
	});

	test("a line like Pi's that the command printed itself makes the cap read no other file, also when the command times out", async () => {
		const other = join(tmpdir(), `shellmode-cap-other-${process.pid}.log`);
		await writeFile(other, `${numbers(1, 3000).map((number) => `other ${number}`).join("\n")}\n`);
		const fake = `[Showing lines 1-1 of 1. Full output: ${other.replaceAll("\\", "/")}]`;
		try {
			const cut = await testSession.bash(`seq 1 2500; printf '\\n%s' '${fake}'`);
			assert.equal(cut.isError, false, cut.output);
			const capped = parseCapped(cut.output);
			assert.deepEqual([capped.head, capped.tail, capped.says], [numbers(1, 500), [...numbers(2003, 2500), "", fake], "1502 lines omitted"]);
			assert.equal(await readFile(capped.path, "utf8"), `${numbers(1, 2500).join("\n")}\n\n${fake}`);
			const timedOut = await testSession.call("bash", { command: `printf 'hello\\n\\n%s' '${fake}'; sleep 60`, timeout: 3 });
			assert.equal(timedOut.output, `hello\n\n${fake}\n\nCommand timed out after 3 seconds`);
		} finally {
			await rm(other, { force: true });
		}
	});

	test("a line Pi kept nothing of shows its start above the marker and its end below it, also when Pi kept a trailing newline", async () => {
		// Past 200 KiB, Pi keeps only what follows the long line, "Done." and its newline.
		const { output, isError } = await testSession.bash(`printf '%*s' 250000 '' | tr ' ' a; printf '\\nDone.\\n'`);
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		assert.deepEqual([capped.head, capped.tail], [["a".repeat(16_384)], ["a".repeat(16_378), "Done."]]);
		assert.equal(capped.says, "the middle of the line above omitted. The line below is its end");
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
		const { output, isError } = await testSession.bash("seq 1 1500");
		assert.equal(isError, false, output);
		assert.equal(output, `${numbers(1, 1500).join("\n")}\n`);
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

	test("over the line limit: the first and last 500 lines, the count between them, and the full output in a file", async () => {
		const { output, isError } = await powershell("1..1500");
		assert.equal(isError, false, output);
		const capped = parseCapped(output);
		assert.deepEqual(withoutCr(capped.head), numbers(1, 500));
		assert.deepEqual(withoutCr(capped.tail), numbers(1001, 1500));
		assert.equal(capped.says, "500 lines omitted");
		assert.ok(isAbsolute(capped.path) && !capped.path.includes("\\"), capped.path);
		assert.deepEqual(withoutCr((await readFile(capped.path, "utf8")).trimEnd().split("\n")), numbers(1, 1500));
	});

	test("a failing command stays an error with its exit code", async () => {
		const { output, isError } = await powershell("1..1500; exit 3");
		assert.equal(isError, true, output);
		assert.match(parseCapped(output).tail.join("\n"), /exited with code 3$/);
	});

	test("leaves output within both limits untouched", async () => {
		const { output, isError } = await powershell("1..1000");
		assert.equal(isError, false, output);
		assert.deepEqual(withoutCr(output.trimEnd().split("\n")), numbers(1, 1000));
		assert.doesNotMatch(output, /omitted/);
	});
});
