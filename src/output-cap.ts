// Caps the text a shell call returns to the model, the way Codex CLI does: over the line or byte limit, the model gets
// the first and the last half of both budgets with one line between them that says how many lines it does not see and
// where the full output is. The halves are cut by Pi's own head and tail truncation, so lines count as Pi counts them.
// The text the model gets is the view of each nested call's JSON (src/render.ts), unless only the shell's own text fits.
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, truncateHead, truncateTail } from "@earendil-works/pi-coding-agent";
import type { ShellResult } from "./transport.ts";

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
 * A shell tool's description with {@link PI_LIMIT} told in the cap's terms. Pi cuts the shell's text first, so each
 * limit is the smaller of the cap's and Pi's. A view of what Pi kept can have more lines than Pi's limit, and counts
 * against the cap's own. A cap no tighter than Pi's on either leaves Pi's words, which stay the better account of it,
 * as does a Pi that words it otherwise.
 */
export function describeCap(description: string, { maxLines, maxBytes }: OutputCap): string {
	if (maxLines >= DEFAULT_MAX_LINES && maxBytes >= DEFAULT_MAX_BYTES) return description;
	const limits = `${Math.min(maxLines, DEFAULT_MAX_LINES)} lines or ${size(Math.min(maxBytes, DEFAULT_MAX_BYTES))}`;
	const pis = `${DEFAULT_MAX_LINES} lines or ${size(DEFAULT_MAX_BYTES)}`;
	return description.replace(PI_LIMIT, () => `Output over ${limits} keeps only its start and end (of the last ${pis}) and names a temp file with the full output.`);
}

type Content = ShellResult["content"];

/**
 * The line before the status line of an error Pi's shell tool throws after truncating the output: the file Pi saved the
 * full output to, or why it could not. A thrown error has no `details`, so its message is the only place Pi names it.
 */
const PI_TRUNCATED = /(?:^|\n)\[Showing [^\n]*?\. (?:Full output: ([^\n]*)|Could not save the full output: [^\n]*)\]\n\n[^\n]*$/;

/**
 * Runs a shell call and shows the model each text it returns, a thrown error's message included: `view` of the text
 * when that fits the cap, else the text itself when that fits, else the view capped, with a marker that names a file
 * holding the text itself. When Pi truncated the output, that file is Pi's, and when no file holds the text, as Pi or
 * this could not save one, the view stays whole. With the cap `false`, the model gets the view. Everything else in the
 * result stays as it was.
 */
export async function capOutput(run: () => Promise<ShellResult>, cap: OutputCap | false, tool: string, view: (text: string) => string = (text) => text): Promise<ShellResult> {
	let result: ShellResult;
	try {
		result = await run();
	} catch (error) {
		if (!(error instanceof Error)) throw error;
		const pi = PI_TRUNCATED.exec(error.message);
		// Pi kept only the end of the output and no file holds the rest, so the model sees all Pi kept.
		const message = await capText(error.message, pi && pi[1] === undefined ? false : cap, tool, pi?.[1], view);
		throw message === error.message ? error : new Error(message, { cause: error });
	}
	// The same holds for a result.
	const kept = result.details?.fullOutputError === undefined ? cap : false;
	return { ...result, content: await capContent(result.content, kept, tool, result.details?.fullOutputPath, view) };
}

/**
 * Caps each text of a tool result's `content`. `saved` is the file that already holds the full output, if the tool saved
 * one. Otherwise an over-long text is saved to `pi-<tool>-<random hex>.log` in the temp dir.
 */
function capContent(content: Content, cap: OutputCap | false, tool: string, saved: string | undefined, view: (text: string) => string): Promise<Content> {
	return Promise.all(content.map(async (part) => (part.type === "text" ? { ...part, text: await capText(part.text, cap, tool, saved, view) } : part)));
}

async function capText(text: string, cap: OutputCap | false, tool: string, saved: string | undefined, view: (text: string) => string): Promise<string> {
	const shown = view(text);
	if (cap === false) return shown;
	const cut = cutMiddle(shown, cap);
	if (!cut) return shown;
	// A view can take more lines than the text, as a table gives each row its own.
	if (shown !== text && !cutMiddle(text, cap)) return text;
	const path = saved ?? (await saveOutput(text, tool));
	// With no file to point at, the model sees the whole view rather than lose its middle.
	if (path === undefined) return shown;
	const lines = `${cut.omitted} ${cut.omitted === 1 ? "line" : "lines"}`;
	const file = path.replaceAll("\\", "/");
	// The file's lines are not the view's.
	const marker = shown === text ? `[... ${lines} omitted. Full output: ${file}]` : `[... ${lines} of the view omitted. Full output, with the JSON as printed: ${file}]`;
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
