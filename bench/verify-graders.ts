// Proves each grader: it must fail on the task's starting state (the snapshot with the task's overlay, and the
// services as the task starts them) and pass once the reference solution's files and tracker updates are applied.
// Usage: node bench/verify-graders.ts [--tasks a,b]
import { parseArgs } from "node:util";
import { applyUpdates, createServices, removeServices } from "./services.ts";
import { loadTask, parseTaskIds, referenceUpdates } from "./tasks.ts";
import { applySolution, createWorkspace, grade, removeWorkspace } from "./workspace.ts";

const { values } = parseArgs({ options: { tasks: { type: "string" } } });

let ok = true;
for (const id of parseTaskIds(values.tasks)) {
	const task = await loadTask(id);
	const updates = await referenceUpdates(task);
	for (const variant of ["start", "reference"] as const) {
		const services = await createServices(task, "core");
		const workspace = await createWorkspace(task);
		try {
			if (variant === "reference") {
				await applySolution(workspace, task);
				applyUpdates(services, updates);
			}
			const { passed, output } = await grade(workspace, task, services.dir);
			const expected = variant === "reference";
			ok &&= passed === expected;
			const counts = output.match(/^ℹ (tests|pass|fail) \d+$/gm)?.map((line) => line.slice(2)).join(", ") ?? "no summary";
			console.log(`${passed === expected ? "ok  " : "BAD "} ${id.padEnd(20)} ${variant.padEnd(9)} ${passed ? "passes" : "fails "}  (${counts})`);
			if (passed !== expected) console.log(output.slice(-3000));
		} finally {
			await removeWorkspace(workspace);
			await removeServices(services);
		}
	}
}
process.exitCode = ok ? 0 : 1;
