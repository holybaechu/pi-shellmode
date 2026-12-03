// The powershell override on Windows, in PowerShell 7 and in Windows PowerShell 5.1. Pi starts pwsh when it finds it,
// and 5.1 otherwise, so the 5.1 suite hides pwsh from PATH and ProgramFiles while it runs.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, win32 } from "node:path";
import { after, before, describe, test } from "node:test";
import { type ExtensionAPI, getPowerShellConfig } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createShellmodeExtension } from "../src/index.ts";
import { openSession, type TestSession } from "./session.ts";

const WINDOWS = process.platform === "win32";

interface Edition {
	readonly name: string;
	/** Why the suite cannot run here, if it cannot. */
	readonly skip: string | false;
	/** The executable Pi starts. */
	readonly executable: string;
	/** Hides pwsh from Pi's PowerShell lookup, so Pi falls back to 5.1. */
	readonly hidePwsh: boolean;
	/** The section's parallel line holds `cmdlet`, and the test runs three calls with `command`. */
	readonly parallel: { readonly cmdlet: string; readonly command: string };
}

const EDITIONS: readonly Edition[] = [
	{
		name: "PowerShell 7",
		skip: !WINDOWS ? "the powershell tool is Windows only" : piPowerShell() !== "pwsh.exe" && "PowerShell 7 is not installed",
		executable: "pwsh.exe",
		hidePwsh: false,
		parallel: { cmdlet: "`ForEach-Object -Parallel`", command: `'x','y','z' | ForEach-Object -Parallel { tool write --path "p-$_.txt" --content $_ }` },
	},
	{
		name: "Windows PowerShell 5.1",
		skip: !WINDOWS && "the powershell tool is Windows only",
		executable: "powershell.exe",
		hidePwsh: true,
		parallel: {
			cmdlet: "`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
			command: [
				`$jobs = 'x','y','z' | ForEach-Object { Start-Job -ScriptBlock { param($n) Set-Location -LiteralPath $using:PWD; tool write --path "p-$n.txt" --content $n } -ArgumentList $_ }`,
				"$jobs | Receive-Job -Wait -AutoRemoveJob",
			].join("\n"),
		},
	},
];

/** Echoes its arguments as JSON, so a test sees exactly what reached the tool. */
function probeTool(pi: ExtensionAPI) {
	pi.registerTool({
		name: "probe",
		label: "probe",
		description: "Echo the arguments as JSON.",
		parameters: Type.Object({ n: Type.Integer(), s: Type.Optional(Type.String()), x: Type.Optional(Type.Number()) }),
		execute: async (_toolCallId, params) => ({ content: [{ type: "text", text: JSON.stringify(params) }], details: undefined }),
	});
}

interface ToolCallRecord {
	readonly toolName: string;
	readonly toolCallId: string;
	readonly parentToolCallId: string | undefined;
}

/** The PowerShell Pi starts now. */
function piPowerShell(): string | undefined {
	try {
		return win32.basename(getPowerShellConfig().shell).toLowerCase();
	} catch {
		return undefined;
	}
}

/** Drops every PATH dir that holds pwsh.exe and points ProgramFiles at an empty dir. Returns the undo. */
async function hidePwsh(): Promise<() => Promise<void>> {
	const { PATH, ProgramFiles } = process.env;
	const empty = await mkdtemp(join(tmpdir(), "no-pwsh-"));
	process.env.PATH = (PATH ?? "").split(delimiter).filter((dir) => dir !== "" && !existsSync(join(dir, "pwsh.exe"))).join(delimiter);
	process.env.ProgramFiles = empty;
	return async () => {
		process.env.PATH = PATH;
		process.env.ProgramFiles = ProgramFiles;
		await rm(empty, { recursive: true, force: true });
	};
}

async function waitForFile(path: string, timeoutMs: number): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (existsSync(path)) {
			const text = await readFile(path, "utf8");
			if (text.trim() !== "") return text;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`${path} did not appear within ${timeoutMs}ms`);
}

for (const edition of EDITIONS) {
	describe(`powershell with bash removed, in ${edition.name}`, { skip: edition.skip }, () => {
		let testSession: TestSession;
		let cwd: string;
		let restore = async () => {};
		const toolCalls: ToolCallRecord[] = [];
		const record = (pi: ExtensionAPI) => {
			pi.on("tool_call", (event) => {
				toolCalls.push({ toolName: event.toolName, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId });
			});
		};
		const powershell = (command: string) => testSession.run("powershell", command);

		before(async () => {
			if (edition.hidePwsh) restore = await hidePwsh();
			testSession = await openSession({ extensionFactories: [createShellmodeExtension(), probeTool, record], tools: ["+powershell", "-bash"] });
			cwd = testSession.cwd;
		});

		after(async () => {
			await testSession?.dispose();
			await restore();
		});

		test(`Pi starts ${edition.executable}`, () => {
			assert.equal(piPowerShell(), edition.executable);
		});

		test("requests declare powershell alone, and tool --list works through it", async () => {
			const { declared, output, isError } = await powershell("tool --list");
			assert.equal(isError, false, output);
			assert.deepEqual([...declared.keys()], ["powershell"]);
			assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["edit", "powershell", "probe", "read", "write"]);
			const names = output.trim().split(/\r?\n/).map((line) => line.split(/\s+/, 1)[0]);
			assert.deepEqual(names.sort(), ["edit", "probe", "write"]);
		});

		test("the powershell description carries the Shellmode section in PowerShell syntax", async () => {
			const description = (await testSession.declarations()).get("powershell")?.description ?? "";
			assert.match(description, /^Execute a PowerShell command/);
			assert.match(description, /\n\nThis shell has a `tool` command/);
			assert.match(description, /`\$LASTEXITCODE` holds the exit code/);
			assert.ok(description.includes(`- Run independent calls in parallel with ${edition.parallel.cmdlet}.\n`), description);
			assert.match(description, /\n- probe --n <int> \[--s <str>\] \[--x <num>\]: Echo the arguments as JSON\.$/);
			assert.doesNotMatch(description, /<<'EOF'|this bash call|xargs/);
		});

		test(`the powershell description is exactly test/fixtures/${edition.executable}.description.txt`, async () => {
			const description = (await testSession.declarations()).get("powershell")?.description;
			assert.equal(description, await readFile(new URL(`./fixtures/${edition.executable}.description.txt`, import.meta.url), "utf8"));
		});

		test("Select-String, tables, lists, Get-ChildItem and errors print plain text, without ANSI escapes", async () => {
			await mkdir(join(cwd, "plain", "sub"), { recursive: true });
			await writeFile(join(cwd, "plain", "needle.txt"), "the needle is here\n");
			const cases: [string, RegExp][] = [
				[String.raw`Select-String -Path plain\needle.txt -Pattern needle`, /needle\.txt:1:the needle is here/],
				["[pscustomobject]@{ Name = 'alpha'; Size = 1 } | Format-Table", /^alpha +1\r?$/m],
				["[pscustomobject]@{ Name = 'beta'; Size = 2 } | Format-List", /^Name : beta\r?$/m],
				["Get-ChildItem plain", /^d-+ .* sub *\r?$/m],
				["Get-Variable nope", /Get-Variable/],
				[`node -e "process.stderr.write('boom\\n')" 2>&1`, /boom/],
			];
			for (const [command, expected] of cases) {
				const { output } = await powershell(command);
				assert.match(output, expected);
				assert.ok(!output.includes("\x1b"), `${command}: ${JSON.stringify(output)}`);
			}
		});

		test("a call starts with no $LASTEXITCODE and no errors, and its exit status follows its own statements", async () => {
			const fresh = await powershell(`"lec=[$LASTEXITCODE] errors=$($Error.Count)"`);
			assert.equal(fresh.output.trim(), "lec=[] errors=0");
			// Pi's rule for 5.1: a last statement that only failed on native stderr through 2>&1 still exits 0.
			const warned = await powershell(`node -e "process.stderr.write('warn\\n')" 2>&1 | Select-Object -Last 3`);
			assert.equal(warned.isError, false, warned.output);
			assert.match(warned.output, /warn/);
			const exited = await powershell("exit 7");
			assert.equal(exited.isError, true, exited.output);
			assert.match(exited.output, /exited with code 7/);
		});

		test("a flag value with spaces, double quotes, backslashes and non-ASCII reaches the tool exactly", async () => {
			const value = String.raw`say "hi" and ""twice"" to C:\Users\x\a b\ é 한글`;
			const { output, isError } = await powershell(`tool probe --n 1 --s '${value}'`);
			assert.equal(isError, false, output);
			assert.deepEqual(JSON.parse(output), { n: 1, s: value });
		});

		test("a backslash path reaches the tool as a path", async () => {
			const { output, isError } = await powershell(String.raw`tool write --path 'dir\sub dir\é.txt' --content 'C:\x\y'`);
			assert.equal(isError, false, output);
			assert.equal(await readFile(join(cwd, "dir", "sub dir", "é.txt"), "utf8"), String.raw`C:\x\y`);
		});

		test("an integer flag parses, and numbers PowerShell would convert reach string flags as typed", async () => {
			const { output, isError } = await powershell("tool probe --n 42 --s 1.50 --x 0.25; tool probe --n 7 --s 0x10; tool probe --n 1 --s=007");
			assert.equal(isError, false, output);
			assert.deepEqual(output.trim().split(/\r?\n/).map((line) => JSON.parse(line)), [
				{ n: 42, s: "1.50", x: 0.25 },
				{ n: 7, s: "0x10" },
				{ n: 1, s: "007" },
			]);
		});

		test("$LASTEXITCODE holds 0, 1, 2 and 3", async () => {
			const { output } = await powershell(
				[
					`tool probe --n 1 > $null; "ok=$LASTEXITCODE"`,
					`tool edit --path missing.txt --edits '[{"oldText":"a","newText":"b"}]' 2> $null; "failed=$LASTEXITCODE"`,
					`tool probe --nope 1 2> $null; "usage=$LASTEXITCODE"`,
				].join("\n"),
			);
			assert.match(output, /ok=0\r?\nfailed=1\r?\nusage=2/);
			// A process that outlives the call finds the bridge closed.
			const late = `Start-Sleep 1; tool write --path late.txt --content x; "late=$LASTEXITCODE" | Set-Content late.log`;
			const encoded = Buffer.from(late, "utf16le").toString("base64");
			const started = await powershell(
				`Start-Process -WindowStyle Hidden -WorkingDirectory $PWD -FilePath (Get-Process -Id $PID).Path -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'`,
			);
			assert.equal(started.isError, false, started.output);
			assert.equal((await waitForFile(join(cwd, "late.log"), 20_000)).trim(), "late=3");
			assert.equal(existsSync(join(cwd, "late.txt")), false);
		});

		test("tool edit <path> applies two blocks from a here-string to a CRLF file and keeps its line endings", async () => {
			await writeFile(join(cwd, "crlf.txt"), "one\r\ntwo\r\nthree\r\nfour\r\n");
			const { output, isError } = await powershell(
				["@'", "<<<<<<< SEARCH", "one", "two", "=======", "uno", "dos", ">>>>>>> REPLACE", "", "<<<<<<< SEARCH", "four", "=======", "cuatro", ">>>>>>> REPLACE", "'@ | tool edit crlf.txt"].join("\n"),
			);
			assert.equal(isError, false, output);
			assert.equal(await readFile(join(cwd, "crlf.txt"), "utf8"), "uno\r\ndos\r\nthree\r\ncuatro\r\n");
		});

		test("tool write <path> writes a here-string's non-ASCII text, each line ending in a newline", async () => {
			const lines = ["é 한글 日本", String.raw`  re = /\d+\\/ $HOME "q" 'single'`];
			const { output, isError } = await powershell(["@'", ...lines, "'@ | tool write notes/w.txt"].join("\n"));
			assert.equal(isError, false, output);
			assert.equal(await readFile(join(cwd, "notes", "w.txt"), "utf8"), `${lines.join("\n")}\n`);
		});

		test("tool write follows Set-Location: a relative path lands in the shell's directory", async () => {
			const { output, isError } = await powershell("New-Item -ItemType Directory cd-sub | Out-Null; Set-Location cd-sub; tool write --path cfg.txt --content inner");
			assert.equal(isError, false, output);
			assert.equal(await readFile(join(cwd, "cd-sub", "cfg.txt"), "utf8"), "inner");
			assert.equal(existsSync(join(cwd, "cfg.txt")), false);
		});

		test("after Set-Location into a junction, tool puts a .. path where PowerShell does", async () => {
			await mkdir(join(cwd, "elsewhere", "target"), { recursive: true });
			await symlink(join(cwd, "elsewhere", "target"), join(cwd, "junction"), "junction");
			const { output, isError } = await powershell(
				String.raw`Set-Location junction; tool write --path ..\by-tool.txt --content t; Set-Content -LiteralPath ..\by-shell.txt -Value s`,
			);
			assert.equal(isError, false, output);
			const where = (name: string) => [cwd, join(cwd, "elsewhere")].filter((dir) => existsSync(join(dir, name)));
			assert.equal(where("by-shell.txt").length, 1);
			assert.deepEqual(where("by-tool.txt"), where("by-shell.txt"));
		});

		test("a call from Pi's own directory reaches the tool with the path as typed", async () => {
			const { output, isError } = await powershell("tool write --path typed.txt --content x");
			assert.equal(isError, false, output);
			assert.equal(output.trim(), "Successfully wrote to typed.txt");
		});

		test("the description's tool edit example runs as written", async () => {
			const description = (await testSession.declarations()).get("powershell")?.description ?? "";
			const example = /^@'\n[^]*?\n'@ \| tool edit \S+$/m.exec(description)?.[0];
			assert.ok(example, "no tool edit example in the powershell description");
			await mkdir(join(cwd, "src"), { recursive: true });
			await writeFile(join(cwd, "src", "app.js"), "// app\r\nconst retries = 3;\r\n");
			const { output, isError } = await powershell(example);
			assert.equal(isError, false, output);
			assert.equal(await readFile(join(cwd, "src", "app.js"), "utf8"), "// app\r\nconst retries = 5;\r\n");
		});

		test("Pi's PowerShell command line carries a 20,000-character command intact", async () => {
			const unit = String.raw`C:\a\\b "dq" 'sq' é 한글 `;
			const text = unit.repeat(Math.ceil(20_000 / unit.length)).slice(0, 20_000);
			const command = ["@'", text, "'@ | tool write long.txt"].join("\n");
			assert.ok(command.length > 20_000);
			const { output, isError } = await powershell(command);
			assert.equal(isError, false, output);
			assert.equal(await readFile(join(cwd, "long.txt"), "utf8"), `${text}\n`);
		});

		test("the section's parallel form runs nested calls in parallel under the powershell call, from where the shell is", async () => {
			const before = toolCalls.length;
			// Brackets are wildcards to a plain Set-Location, and common in route folders such as app/[id].
			const enter = "New-Item -ItemType Directory -Path 'par[1]' | Out-Null; Set-Location -LiteralPath 'par[1]'";
			const { id, output, isError } = await powershell(`${enter}\n${edition.parallel.command}`);
			assert.equal(isError, false, output);
			for (const name of ["x", "y", "z"]) assert.equal(await readFile(join(cwd, "par[1]", `p-${name}.txt`), "utf8"), name);
			const nested = toolCalls.slice(before).filter((call) => call.toolName === "write");
			assert.equal(nested.length, 3);
			for (const call of nested) assert.equal(call.parentToolCallId, id);
		});
	});
}

describe("bash and powershell both selected", { skip: !WINDOWS && "the powershell tool is Windows only" }, () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension()], tools: ["+powershell"] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("requests declare both shells, each with its own Shellmode section, and tool works in both", async () => {
		const declared = await testSession.declarations();
		assert.deepEqual([...declared.keys()].sort(), ["bash", "powershell"]);
		const bash = declared.get("bash")?.description ?? "";
		const powershell = declared.get("powershell")?.description ?? "";
		assert.match(bash, /\n\nThis shell has .*\n[^]*^tool edit src\/app\.js <<'EOF'$/m);
		assert.match(powershell, /\n\nThis shell has .*\n[^]*^'@ \| tool edit src\/app\.js$/m);
		for (const shell of ["bash", "powershell"] as const) {
			const { output, isError } = await testSession.run(shell, "tool --list");
			assert.equal(isError, false, `${shell}: ${output}`);
			assert.match(output, /^write\s/m, shell);
		}
	});

	test("bash output keeps its escapes, and the command starts on line 1", async () => {
		const { output, isError } = await testSession.run("bash", String.raw`printf '\033[7m%s\033[0m\n' "$LINENO"`);
		assert.equal(isError, false, output);
		assert.equal(output, "\x1b[7m1\x1b[0m\n");
	});
});
