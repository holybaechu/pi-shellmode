// Long tool results become files the agent searches, like Cursor's "dynamic context discovery": a response over
// Pi's own bash truncation limit goes to a file next to the work dir, and the model gets a short notice instead.
// Pi's built-in tools cap their own output, so only the other tools' results are spilled.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, type ExtensionAPI, formatSize, truncateLine } from "@earendil-works/pi-coding-agent";

const BUILT_IN = new Set(["bash", "powershell", "read", "edit", "write", "grep", "find", "ls"]);
const HEAD_LINES = 20;
const TAIL_LINES = 10;

/**
 * Writes a result's text to `<parent of the work dir>/tool-output/<tool>-<n>.txt` when it has more than
 * DEFAULT_MAX_LINES lines or DEFAULT_MAX_BYTES bytes, and replaces it with a notice: its size, the file, and its
 * first and last lines. The work dir's parent is outside the git repo, so the files never show in its diff.
 */
export function spillLongResults(pi: ExtensionAPI): void {
	// Per session: the arm's extension list is shared by concurrent runs.
	let spilled = 0;
	pi.on("tool_result", async (event, ctx) => {
		// A nested call's result goes to the script that made it, not to the model.
		if (BUILT_IN.has(event.toolName) || event.parentToolCallId !== undefined) return undefined;
		const text = event.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
		const lines = text.split("\n");
		const bytes = Buffer.byteLength(text);
		if (lines.length <= DEFAULT_MAX_LINES && bytes <= DEFAULT_MAX_BYTES) return undefined;

		const dir = join(dirname(ctx.cwd), "tool-output");
		const file = join(dir, `${event.toolName}-${++spilled}.txt`);
		await mkdir(dir, { recursive: true });
		await writeFile(file, text);
		const omitted = lines.length - HEAD_LINES - TAIL_LINES;
		const excerpt = omitted > 0 ? [...lines.slice(0, HEAD_LINES), `[... ${omitted} lines omitted ...]`, ...lines.slice(-TAIL_LINES)] : lines;
		const notice = [
			`The output is ${lines.length} lines (${formatSize(bytes)}), too long to show here. The full output is in ${file.replaceAll("\\", "/")}. Search it with grep or read it in parts.`,
			omitted > 0 ? `Its first ${HEAD_LINES} and last ${TAIL_LINES} lines:` : "Its lines, shortened:",
			...excerpt.map((line) => truncateLine(line).text),
		].join("\n");
		// Returning content without structuredContent drops the structured content.
		return { content: [{ type: "text", text: notice }, ...event.content.filter((part) => part.type !== "text")] };
	});
}
