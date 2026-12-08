// Caps the text a shell call returns to the model, the way Codex CLI does: over the line or byte limit, the model gets
// the first and the last half of both budgets with one line between them that says what it does not see and where the
// full output is. Lines count as Pi counts them. A half fills its byte budget, so a line too long for what is left shows
// its start at the end of the head, or its end at the start of the tail.
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShellExecute } from "./transport.ts";

export interface OutputCap {
	readonly maxLines: number;
	readonly maxBytes: number;
}

/** 32 KiB and 1,000 lines. */
export const DEFAULT_OUTPUT_CAP: OutputCap = { maxBytes: 32_768, maxLines: 1_000 };

type ShellResult = Awaited<ReturnType<ShellExecute>>;
type Content = ShellResult["content"];

/**
 * The line before the status line of an error Pi's shell tool throws after truncating the output: the file Pi saved the
 * full output to, or why it could not. A thrown error has no `details`, so its message is the only place Pi names it.
 */
const PI_TRUNCATED = /(?:^|\n)\[Showing [^\n]*?\. (?:Full output: ([^\n]*)|Could not save the full output: [^\n]*)\]\n\n[^\n]*$/;

/**
 * Runs a shell call and caps each text it returns to the model, a thrown error's message included. When Pi truncated
 * the output itself, the marker points at the file Pi saved, and when Pi could not save one the text stays whole.
 * Everything else in the result stays as it was.
 */
export async function capOutput(run: () => Promise<ShellResult>, cap: OutputCap, tool: string): Promise<ShellResult> {
	let result: ShellResult;
	try {
		result = await run();
	} catch (error) {
		if (!(error instanceof Error)) throw error;
		const pi = PI_TRUNCATED.exec(error.message);
		// Pi kept only the end of the output and no file holds the rest, so the model sees all Pi kept.
		if (pi && pi[1] === undefined) throw error;
		const message = await capText(error.message, cap, tool, pi?.[1]);
		throw message === error.message ? error : new Error(message, { cause: error });
	}
	// The same holds for a result.
	if (result.details?.fullOutputError !== undefined) return result;
	return { ...result, content: await capContent(result.content, cap, tool, result.details?.fullOutputPath) };
}

/**
 * Caps each text of a tool result's `content`. `saved` is the file that already holds the full output, if the tool saved
 * one. Otherwise an over-long text is saved to `pi-<tool>-<random hex>.log` in the temp dir.
 */
function capContent(content: Content, cap: OutputCap, tool: string, saved: string | undefined): Promise<Content> {
	return Promise.all(content.map(async (part) => (part.type === "text" ? { ...part, text: await capText(part.text, cap, tool, saved) } : part)));
}

async function capText(text: string, cap: OutputCap, tool: string, saved: string | undefined): Promise<string> {
	const cut = cutMiddle(text, cap);
	if (!cut) return text;
	const path = saved ?? (await saveOutput(text, tool));
	// With no file to point at, the model sees the whole text rather than lose its middle.
	if (path === undefined) return text;
	return [...cut.head, `[... ${omission(cut.omitted)}. Full output: ${path.replaceAll("\\", "/")}]`, ...cut.tail].join("\n");
}

/**
 * What the marker says the model does not see. The marker sits between the head and the tail, so the line above it is
 * the head's last and the line below it the tail's first.
 */
function omission(omitted: Omitted): string {
	if (omitted.kind === "middle") return "the middle of the line above omitted. The line below is its end";
	const parts = [
		...(omitted.restAbove ? ["the rest of the line above"] : []),
		...(omitted.lines > 0 ? [`${omitted.lines} ${omitted.lines === 1 ? "line" : "lines"}`] : []),
		...(omitted.startBelow ? ["the start of the line below"] : []),
	];
	const list = parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
	return `${list} omitted`;
}

/** Writes `text` where Pi writes its own output files: `pi-<tool>-<random hex>.log` in the temp dir, for the user alone. */
async function saveOutput(text: string, tool: string): Promise<string | undefined> {
	const path = join(tmpdir(), `pi-${tool}-${randomBytes(8).toString("hex")}.log`);
	try {
		await writeFile(path, text, { mode: 0o600, flag: "wx" });
		return path;
	} catch {
		return undefined;
	}
}

/**
 * What the head and tail leave out: whole lines, and whether the head's last line lacks its rest and the tail's first
 * its start. Or the middle of one line, whose start ends the head and whose end starts the tail.
 */
type Omitted = { readonly kind: "lines"; readonly lines: number; readonly restAbove: boolean; readonly startBelow: boolean } | { readonly kind: "middle" };

/**
 * The head and tail of `text` within half of each budget, and what they leave out, or undefined when the text is within
 * both limits or the halves would show all of it.
 */
function cutMiddle(text: string, { maxLines, maxBytes }: OutputCap): { head: string[]; tail: string[]; omitted: Omitted } | undefined {
	const lines = countedLines(text);
	if (lines.length <= maxLines && Buffer.byteLength(text) <= maxBytes) return undefined;
	const half = { maxLines: Math.floor(maxLines / 2), maxBytes: Math.floor(maxBytes / 2) };
	const head = fill(lines, half, startOf);
	const tail = fill(lines.toReversed(), { maxLines: maxLines - half.maxLines, maxBytes: maxBytes - half.maxBytes }, endOf);
	// The lines from `first` up to `end` are the ones neither half shows whole.
	const first = head.shown.length - (head.cut ? 1 : 0);
	const end = lines.length - tail.shown.length + (tail.cut ? 1 : 0);
	const shown = { head: head.shown, tail: tail.shown.toReversed() };
	// Just over the byte limit, the halves can share a line and together show every line.
	if (end <= first) return undefined;
	if (head.cut && tail.cut && end - first === 1) {
		// Both halves cut the same line, and may show all of it between them.
		if (shown.head.at(-1)!.length + shown.tail[0]!.length >= lines[first]!.length) return undefined;
		return { ...shown, omitted: { kind: "middle" } };
	}
	return { ...shown, omitted: { kind: "lines", lines: end - first - (head.cut ? 1 : 0) - (tail.cut ? 1 : 0), restAbove: head.cut, startBelow: tail.cut } };
}

/** The lines of `text` as Pi counts them: a newline ends a line, so a last newline starts no line of its own. */
function countedLines(text: string): string[] {
	if (text === "") return [];
	const lines = text.split("\n");
	if (text.endsWith("\n")) lines.pop();
	return lines;
}

/**
 * The first of `lines` that fit both limits, a newline between each two, and then as much of the next line as `part`
 * fits in the bytes left. `cut` says the last line shown is such a part.
 */
function fill(lines: readonly string[], { maxLines, maxBytes }: OutputCap, part: (line: string, bytes: number) => string): { shown: string[]; cut: boolean } {
	const shown: string[] = [];
	let bytes = 0;
	for (const line of lines) {
		if (shown.length === maxLines) break;
		const newline = shown.length > 0 ? 1 : 0;
		const left = maxBytes - bytes - newline;
		const size = Buffer.byteLength(line);
		if (size > left) {
			const piece = left > 0 ? part(line, left) : "";
			if (piece !== "") shown.push(piece);
			return { shown, cut: piece !== "" };
		}
		bytes += newline + size;
		shown.push(line);
	}
	return { shown, cut: false };
}

/** The longest start of `line` within `bytes` bytes of UTF-8, cut between characters. */
function startOf(line: string, bytes: number): string {
	const utf8 = Buffer.from(line);
	let end = bytes;
	// A byte of the form 10xxxxxx continues a character, so the cut moves back to where that character starts.
	while (end > 0 && ((utf8[end] ?? 0) & 0xc0) === 0x80) end--;
	return utf8.subarray(0, end).toString();
}

/** The longest end of `line` within `bytes` bytes of UTF-8, cut between characters. */
function endOf(line: string, bytes: number): string {
	const utf8 = Buffer.from(line);
	let start = utf8.length - bytes;
	while (start < utf8.length && ((utf8[start] ?? 0) & 0xc0) === 0x80) start++;
	return utf8.subarray(start).toString();
}
