// Caps the text a shell call returns to the model, the way Codex CLI does: over the line or byte limit, the model gets
// the first and the last half of both budgets with one line between them that says how many lines it does not see and
// where the full output is. The halves are cut by Pi's own head and tail truncation, so lines count as Pi counts them.
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, truncateHead, truncateTail } from "@earendil-works/pi-coding-agent";
import type { ShellExecute } from "./transport.ts";

export interface OutputCap {
	readonly maxLines: number;
	readonly maxBytes: number;
}

/** 10 KiB and 256 lines. */
export const DEFAULT_OUTPUT_CAP: OutputCap = { maxBytes: 10_240, maxLines: 256 };

/** What Pi's shell tools say about truncating their output, which the cap makes untrue. A test pins it to Pi's words. */
export const PI_LIMIT = "Output is truncated to last 2000 lines or 50KB (whichever is hit first). If truncated, full output is saved to a temp file.";

const size = (bytes: number): string => (bytes % 1024 ? `${bytes} bytes` : `${bytes / 1024}KB`);

/**
 * A shell tool's description with {@link PI_LIMIT} told in the cap's terms. Pi cuts first, so each limit is the
 * smaller of the cap's and Pi's. A cap no tighter than Pi's on either leaves Pi's words, which stay the better account
 * of it, as does a Pi that words it otherwise.
 */
export function describeCap(description: string, { maxLines, maxBytes }: OutputCap): string {
	if (maxLines >= DEFAULT_MAX_LINES && maxBytes >= DEFAULT_MAX_BYTES) return description;
	const limits = `${Math.min(maxLines, DEFAULT_MAX_LINES)} lines or ${size(Math.min(maxBytes, DEFAULT_MAX_BYTES))}`;
	const pis = `${DEFAULT_MAX_LINES} lines or ${size(DEFAULT_MAX_BYTES)}`;
	return description.replace(PI_LIMIT, () => `Output over ${limits} keeps only its start and end (of the last ${pis}) and names a temp file with the full output.`);
}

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
	const marker = `[... ${cut.omitted} ${cut.omitted === 1 ? "line" : "lines"} omitted. Full output: ${path.replaceAll("\\", "/")}]`;
	return [...cut.head, marker, cut.tail].join("\n");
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
 * The head and tail of `text` within half of each budget, and how many lines they do not show in full, or undefined
 * when the text is within both limits or the halves would show all of it.
 */
function cutMiddle(text: string, { maxLines, maxBytes }: OutputCap): { head: string[]; tail: string; omitted: number } | undefined {
	const half = { maxLines: Math.floor(maxLines / 2), maxBytes: Math.floor(maxBytes / 2) };
	const head = truncateHead(text, half);
	if (head.totalLines <= maxLines && head.totalBytes <= maxBytes) return undefined;
	const tail = truncateTail(text, { maxLines: maxLines - half.maxLines, maxBytes: maxBytes - half.maxBytes });
	// Pi's tail keeps the end of a line too long for its budget when only blank lines follow it. That line is cut.
	const omitted = head.totalLines - head.outputLines - tail.outputLines + (tail.lastLinePartial ? 1 : 0);
	// Just over the byte limit, the halves can share a line and together show every line.
	if (omitted <= 0) return undefined;
	return { head: head.outputLines > 0 ? [head.content] : [], tail: tail.content, omitted };
}
