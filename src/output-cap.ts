// Caps the text a shell call returns to the model, the way Codex CLI does: over the line or byte limit, the model gets
// the first and the last half of both budgets with one line between them that says what it does not see and where the
// full output is. Lines count as Pi counts them. A half shows the whole lines that fit its bytes. A long line that does
// not fit what is left shows its start at the end of the head, or its end at the start of the tail.
//
// Past 2,000 lines or 50 KiB, Pi's shell tools keep only the end of the output and save all of it to a file. The head
// and the tail then come from that file, so the head is the start of the output, not the start of what Pi kept.
import { randomBytes } from "node:crypto";
import { open, writeFile } from "node:fs/promises";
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

/**
 * A line that does not fit what is left of a half shows in part only when it is longer than this, or when the half
 * shows nothing else. A shorter one is left out whole, as a piece of it tells the model little.
 */
const LONG_LINE = 512;

/**
 * How far each read of Pi's file goes past its half's bytes: {@link LONG_LINE} and a character more. A line the read
 * cuts off is then longer than both what is left of the half and `LONG_LINE`, so the half treats its piece as the line.
 */
const READ_PAST = LONG_LINE + 4;

/**
 * The line Pi's shell tools add after the end of the output they kept, and the status line after it when the call
 * failed: the first line Pi kept, and the file Pi saved all of the output to, or why it could not.
 */
const PI_TRUNCATED = /\n\n\[Showing (?:lines |last [^\n]*? of line )(\d+)[^\n]*?\. (?:Full output: ([^\n]*)|Could not save the full output: [^\n]*)\](\n\n[^\n]*)?$/;

/**
 * Runs a shell call and caps each text it returns to the model, a thrown error's message included. Everything else in
 * the result stays as it was.
 */
export async function capOutput(run: () => Promise<ShellResult>, cap: OutputCap, tool: string): Promise<ShellResult> {
	let result: ShellResult;
	try {
		result = await run();
	} catch (error) {
		if (!(error instanceof Error)) throw error;
		// A thrown error has no `details`, so only its message can say that Pi cut the output.
		const message = await capText(error.message, cap, tool, true);
		throw message === error.message ? error : new Error(message, { cause: error });
	}
	// Pi kept only the end of the output and no file holds the rest, so the model sees all Pi kept.
	if (result.details?.fullOutputError !== undefined) return result;
	const piCut = result.details?.fullOutputPath !== undefined;
	return { ...result, content: await Promise.all(result.content.map(async (part) => (part.type === "text" ? { ...part, text: await capText(part.text, cap, tool, piCut) } : part))) };
}

/**
 * `text` within `cap`. Only where `piMayHaveCut` says Pi may have cut the output is a last line like Pi's taken for
 * Pi's, so that a command printing one itself changes nothing. An over-long text without Pi's line is saved to
 * `pi-<tool>-<random hex>.log` in the temp dir.
 */
async function capText(text: string, cap: OutputCap, tool: string, piMayHaveCut: boolean): Promise<string> {
	const pi = piMayHaveCut ? PI_TRUNCATED.exec(text) : null;
	if (pi) {
		const [, firstKept, path, status = ""] = pi;
		// Pi could not save the output, so the model sees all Pi kept.
		if (path === undefined) return text;
		// Pi names the first line it kept and keeps every line after it.
		const total = Number(firstKept) - 1 + text.slice(0, pi.index).split("\n").length;
		const capped = await capSaved(path, total, cap);
		// The whole output, or its ends and Shellmode's marker line, takes the place of what Pi kept and Pi's line.
		return capped === undefined ? text : `${capped}${status}`;
	}
	const cut = cutMiddle(text, cap);
	if (!cut) return text;
	const path = await saveOutput(text, tool);
	// With no file to point at, the model sees the whole text rather than lose its middle.
	return path === undefined ? text : marked(cut, path);
}

/**
 * The output Pi saved to `path`, `total` lines long, within `cap`: whole when it is within both limits, else its head and
 * tail with the marker line between them. Undefined when the file cannot be read.
 */
async function capSaved(path: string, total: number, cap: OutputCap): Promise<string | undefined> {
	const read = await readEnds(path, cap).catch(() => undefined);
	if (read === undefined) return undefined;
	if (typeof read === "string") {
		const cut = cutMiddle(read, cap);
		return cut ? marked(cut, path) : read;
	}
	return marked(ends(countedLines(read.start), countedLines(read.end).toReversed(), total, cap), path);
}

/**
 * The text of the file at `path` when it is within the byte limit, else the start and the end its halves can show,
 * each {@link READ_PAST} bytes longer. Reads no more than that, as Pi's file can be any size.
 */
async function readEnds(path: string, cap: OutputCap): Promise<string | { start: string; end: string }> {
	const file = await open(path, "r");
	try {
		const { size } = await file.stat();
		if (size <= cap.maxBytes) return (await file.readFile()).toString();
		const budget = split(cap);
		const read = async (position: number, length: number) => {
			const buffer = Buffer.alloc(length);
			const { bytesRead } = await file.read(buffer, 0, length, position);
			return buffer.subarray(0, bytesRead);
		};
		const start = await read(0, Math.min(size, budget.head.maxBytes + READ_PAST));
		const endLength = Math.min(size, budget.tail.maxBytes + READ_PAST);
		const end = await read(size - endLength, endLength);
		return { start: charsTo(start, start.length), end: charsFrom(end, 0) };
	} finally {
		await file.close();
	}
}

/** The head and the tail, with the marker line between them that says what they leave out and names `path`. */
function marked(cut: Ends, path: string): string {
	return [...cut.head.shown, `[... ${omission(cut)}. Full output: ${path.replaceAll("\\", "/")}]`, ...cut.tail.shown.toReversed()].join("\n");
}

/**
 * What the marker says the model does not see. The marker sits between the head and the tail, so the line above it is
 * the head's last and the line below it the tail's first.
 */
function omission({ head, tail, first, end }: Ends): string {
	if (head.cut && tail.cut && end - first === 1) return "the middle of the line above omitted. The line below is its end";
	const lines = end - first - (head.cut ? 1 : 0) - (tail.cut ? 1 : 0);
	const parts = [
		...(head.cut ? ["the rest of the line above"] : []),
		...(lines > 0 ? [`${lines} ${lines === 1 ? "line" : "lines"}`] : []),
		...(tail.cut ? ["the start of the line below"] : []),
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

/** The lines a half shows, from its end of the output inward, and whether the innermost one shows in part. */
interface Half {
	readonly shown: string[];
	readonly cut: boolean;
}

/** A head and a tail of the output. The lines from `first` up to `end` are the ones neither shows whole. */
interface Ends {
	readonly head: Half;
	readonly tail: Half;
	readonly first: number;
	readonly end: number;
}

/**
 * The head and tail of `text` within half of each budget, or undefined when the text is within both limits or the halves
 * would show all of it.
 */
function cutMiddle(text: string, cap: OutputCap): Ends | undefined {
	const lines = countedLines(text);
	if (lines.length <= cap.maxLines && Buffer.byteLength(text) <= cap.maxBytes) return undefined;
	const cut = ends(lines, lines.toReversed(), lines.length, cap);
	const { head, tail, first, end } = cut;
	// Just over the byte limit, the halves can share a line and together show every line.
	if (end <= first) return undefined;
	// Or both cut the same line and show all of it between them.
	if (head.cut && tail.cut && end - first === 1 && head.shown.at(-1)!.length + tail.shown.at(-1)!.length >= lines[first]!.length) return undefined;
	return cut;
}

/**
 * The head that `fromStart` gives and the tail that `fromEnd` gives, within half of each budget, of output `total` lines
 * long. `fromStart` holds the first lines, and `fromEnd` the last, the last line first.
 */
function ends(fromStart: readonly string[], fromEnd: readonly string[], total: number, cap: OutputCap): Ends {
	const budget = split(cap);
	const head = fill(fromStart, budget.head, startOf);
	const tail = fill(fromEnd, budget.tail, endOf);
	return { head, tail, first: head.shown.length - (head.cut ? 1 : 0), end: total - tail.shown.length + (tail.cut ? 1 : 0) };
}

/** Each half's budget. The tail gets the odd line or byte. */
function split({ maxLines, maxBytes }: OutputCap): { head: OutputCap; tail: OutputCap } {
	const head = { maxLines: Math.floor(maxLines / 2), maxBytes: Math.floor(maxBytes / 2) };
	return { head, tail: { maxLines: maxLines - head.maxLines, maxBytes: maxBytes - head.maxBytes } };
}

/** The lines of `text` as Pi counts them: a newline ends a line, so a last newline starts no line of its own. */
function countedLines(text: string): string[] {
	if (text === "") return [];
	const lines = text.split("\n");
	if (text.endsWith("\n")) lines.pop();
	return lines;
}

/**
 * The first of `lines` that fit both limits, a newline between each two. Then, when the next line is long or no line
 * fits, as much of it as `part` fits in the bytes left, and `cut` says the last line shown is such a part.
 */
function fill(lines: readonly string[], { maxLines, maxBytes }: OutputCap, part: (line: string, bytes: number) => string): Half {
	const shown: string[] = [];
	let bytes = 0;
	for (const line of lines) {
		if (shown.length === maxLines) break;
		const newline = shown.length > 0 ? 1 : 0;
		const left = maxBytes - bytes - newline;
		const size = Buffer.byteLength(line);
		if (size > left) {
			const piece = left > 0 && (shown.length === 0 || size > LONG_LINE) ? part(line, left) : "";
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
	return charsTo(Buffer.from(line), bytes);
}

/** The longest end of `line` within `bytes` bytes of UTF-8, cut between characters. */
function endOf(line: string, bytes: number): string {
	const utf8 = Buffer.from(line);
	return charsFrom(utf8, utf8.length - bytes);
}

/** The characters of `utf8` that end by byte `end`, without the one `end` falls inside. */
function charsTo(utf8: Buffer, end: number): string {
	// A streaming decode holds back a character the end cuts.
	return new TextDecoder().decode(utf8.subarray(0, end), { stream: true });
}

/** The characters of `utf8` that start at byte `start` or later, without the one `start` falls inside. */
function charsFrom(utf8: Buffer, start: number): string {
	let from = start;
	// A byte of the form 10xxxxxx continues a character, so the cut moves on to where the next one starts.
	while (from < utf8.length && ((utf8[from] ?? 0) & 0xc0) === 0x80) from++;
	return utf8.subarray(from).toString();
}
