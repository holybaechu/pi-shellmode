// Compares one arm with each other arm on a results dir of one model. R is the geometric mean over tasks of
// median cost(arm) / median cost(other), so every task weighs the same. The p-value shuffles the two arms' runs within
// each task, two-sided on log R, with a fixed seed so it repeats. Runs with `error` set are left out (--resume reruns them).
// Usage: node bench/compare.ts <results dir> <arm> <other arm>... [--perms N]
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { RunRecord } from "./record.ts";
import { TASK_IDS } from "./tasks.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { perms: { type: "string", default: "20000" } } });
const [dir, arm, ...others] = positionals;
if (!dir || !arm || others.length === 0) {
	console.error("Usage: node bench/compare.ts <results dir> <arm> <other arm>... [--perms N]");
	process.exit(2);
}
const perms = Number(values.perms);

const records = (await readFile(join(dir, "runs.jsonl"), "utf8"))
	.split("\n")
	.filter((line) => line.trim() !== "")
	.map((line) => JSON.parse(line) as RunRecord);
const runs = records.filter((run) => run.error === null);
const tasks = TASK_IDS.filter((task) => runs.some((run) => run.task === task));
const of = (name: string, task: string) => runs.filter((run) => run.arm === name && run.task === task);

const median = (values: readonly number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
type Pair = readonly [readonly number[], readonly number[]];
const meanLogRatio = (pairs: readonly Pair[]) => pairs.reduce((sum, [a, b]) => sum + Math.log(median(a) / median(b)), 0) / pairs.length;

// mulberry32, reseeded per comparison.
function shuffler(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = seed;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function permutationP(pairs: readonly Pair[]) {
	const random = shuffler(0x5eed);
	const observed = Math.abs(meanLogRatio(pairs));
	let extreme = 0;
	for (let i = 0; i < perms; i++) {
		const shuffled = pairs.map(([a, b]): Pair => {
			const pool = [...a, ...b];
			for (let j = pool.length - 1; j > 0; j--) {
				const k = Math.floor(random() * (j + 1));
				[pool[j], pool[k]] = [pool[k]!, pool[j]!];
			}
			return [pool.slice(0, a.length), pool.slice(a.length)];
		});
		if (Math.abs(meanLogRatio(shuffled)) >= observed - 1e-12) extreme++;
	}
	return (extreme + 1) / (perms + 1);
}

const pairsOf = (other: string, value: (run: RunRecord) => number) =>
	tasks.map((task): Pair => {
		const a = of(arm, task);
		const b = of(other, task);
		if (a.length === 0 || b.length === 0) throw new Error(`${task}: no runs of ${a.length === 0 ? arm : other}`);
		return [a.map(value), b.map(value)];
	});
const solved = (name: string) => tasks.reduce((sum, task) => sum + of(name, task).filter((run) => run.success).length, 0);
const total = (name: string) => tasks.reduce((sum, task) => sum + of(name, task).length, 0);
const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
const pValue = (p: number) => (p < 0.0001 ? "< 0.0001" : p.toFixed(4));

const models = [...new Set(records.map((run) => run.model))].join(", ");
const lines = [
	`${models}, ${tasks.length} tasks, ${records.length} runs, ${records.length - runs.length} left out with an error.`,
	"",
	row(["Against", "Cost ratio", "p", "Token ratio", "Turns ratio", `Solved by ${arm}`, "Solved by other"]),
	row(["---", "---:", "---:", "---:", "---:", "---:", "---:"]),
	...others.map((other) => {
		const cost = pairsOf(other, (run) => run.cost);
		return row([
			other,
			Math.exp(meanLogRatio(cost)).toFixed(3),
			pValue(permutationP(cost)),
			Math.exp(meanLogRatio(pairsOf(other, (run) => run.tokens.total))).toFixed(3),
			Math.exp(meanLogRatio(pairsOf(other, (run) => run.turns))).toFixed(3),
			`${solved(arm)}/${total(arm)}`,
			`${solved(other)}/${total(other)}`,
		]);
	}),
	"",
	`Median cost per task in USD, and the ratio ${arm} / other:`,
	"",
	row(["Task", arm, ...others.flatMap((other) => [other, "ratio"])]),
	row(["---", "---:", ...others.flatMap(() => ["---:", "---:"])]),
	...tasks.map((task) => {
		const mine = median(of(arm, task).map((run) => run.cost));
		return row([
			task,
			mine.toFixed(4),
			...others.flatMap((other) => {
				const theirs = median(of(other, task).map((run) => run.cost));
				return [theirs.toFixed(4), (mine / theirs).toFixed(2)];
			}),
		]);
	}),
];
console.log(lines.join("\n"));
