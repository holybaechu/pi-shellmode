// Summarizes a results dir: per arm, success and the spread of tokens, non-cache tokens, cost and turns;
// per task x arm, success and median tokens. Prints Markdown and writes it to <dir>/report.md.
// Usage: node bench/report.ts <results dir>
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ARM_NAMES } from "./arms.ts";
import { nonCacheTokens, type RunRecord } from "./record.ts";
import { HELD_OUT_TASK_IDS, TASK_IDS } from "./tasks.ts";

const dir = process.argv[2];
if (!dir) {
	console.error("Usage: node bench/report.ts <results dir>");
	process.exit(2);
}

// A config.json without `catalog` ran the core catalog.
const { catalog = "core" } = JSON.parse(await readFile(join(dir, "config.json"), "utf8")) as { catalog?: string };
const records: RunRecord[] = (await readFile(join(dir, "runs.jsonl"), "utf8"))
	.split("\n")
	.filter((line) => line.trim() !== "")
	.map((line) => JSON.parse(line) as RunRecord);
// The arm table's order, then the arms of older results that the table no longer has, by name.
const recorded = new Set<string>(records.map((record) => record.arm));
const arms = [...ARM_NAMES.filter((arm) => recorded.has(arm)), ...[...recorded].filter((arm) => !(ARM_NAMES as readonly string[]).includes(arm)).sort()];
const tasks = TASK_IDS.filter((task) => records.some((record) => record.task === task));
const byArm = (arm: string, runs = records) => runs.filter((record) => record.arm === arm);

const lines: string[] = [
	"# Results",
	"",
	`${records.length} runs. Model: ${[...new Set(records.map((record) => record.model))].join(", ")}. Thinking: ${[...new Set(records.map((record) => record.thinkingLevel))].join(", ")}. Tool catalog: ${catalog}.`,
	"Cells are median (min-max). Non-cache tokens are input + output + cache writes. A run is solved when the hidden grader passes and no limit aborted it.",
	"",
	"## All runs",
	"",
	...table(
		["Arm", "Solved", "Total tokens", "Non-cache tokens", "Cost", "Turns", "Aborted", "Errors"],
		arms.map((arm) => {
			const runs = byArm(arm);
			return [arm, solvedCell(runs), ...spreadCells(runs), String(runs.filter((run) => run.abort).length), String(runs.filter((run) => run.error).length)];
		}),
	),
	"",
	"## Solved runs only",
	"",
	...table(
		["Arm", "Solved", "Total tokens", "Non-cache tokens", "Cost", "Turns"],
		arms.map((arm) => {
			const solved = byArm(arm).filter((run) => run.success);
			return [arm, String(solved.length), ...spreadCells(solved)];
		}),
	),
	"",
	"## Per task: solved, median total tokens",
	"",
	...table(
		["Task", ...arms],
		tasks.map((task) => [
			HELD_OUT_TASK_IDS.includes(task) ? `${task} (held out)` : task,
			...arms.map((arm) => {
				const runs = byArm(arm).filter((run) => run.task === task);
				return runs.length === 0 ? "" : `${solvedCount(runs)} · ${tokens(median(runs.map((run) => run.tokens.total)))}`;
			}),
		]),
	),
	"",
	"## Tool calls, summed over all runs",
	"",
	...table(
		["Arm", "Model calls", "Nested calls"],
		arms.map((arm) => [arm, callCell(byArm(arm).map((run) => run.toolCalls)), callCell(byArm(arm).map((run) => run.nestedCalls))]),
	),
	"",
];

const markdown = lines.join("\n");
console.log(markdown);
await writeFile(join(dir, "report.md"), markdown);

function spreadCells(runs: readonly RunRecord[]): string[] {
	if (runs.length === 0) return ["", "", "", ""];
	return [
		spread(runs.map((run) => run.tokens.total), tokens),
		spread(runs.map((run) => nonCacheTokens(run.tokens)), tokens),
		spread(runs.map((run) => run.cost), (cost) => `$${cost.toFixed(4)}`),
		String(median(runs.map((run) => run.turns))),
	];
}

function solvedCell(runs: readonly RunRecord[]): string {
	return `${solvedCount(runs)} (${Math.round((100 * runs.filter((run) => run.success).length) / runs.length)}%)`;
}

function solvedCount(runs: readonly RunRecord[]): string {
	return `${runs.filter((run) => run.success).length}/${runs.length}`;
}

function callCell(counts: readonly Readonly<Record<string, number>>[]): string {
	const total = new Map<string, number>();
	for (const record of counts) for (const [name, n] of Object.entries(record)) total.set(name, (total.get(name) ?? 0) + n);
	return [...total].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(", ") || "-";
}

function spread(values: readonly number[], format: (value: number) => string): string {
	return `${format(median(values))} (${format(Math.min(...values))}-${format(Math.max(...values))})`;
}

function median(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function tokens(value: number): string {
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
	if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
	return String(Math.round(value));
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
	return [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)];
}
