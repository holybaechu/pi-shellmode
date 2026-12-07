// The powershell override on Windows, in PowerShell 7 and in Windows PowerShell 5.1. Pi starts pwsh when it finds it,
// and 5.1 otherwise, so the 5.1 suite hides pwsh from PATH and ProgramFiles while it runs.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, win32 } from "node:path";
import { after, before, describe, test } from "node:test";
import { createCodemodeExtension, createToolSearchExtension, type ExtensionAPI, getPowerShellConfig } from "@earendil-works/pi-coding-agent";
import { createShellmodeExtension } from "../src/index.ts";
import { mcpExtension, mcpServer, openSession, probeTool, type ShellResult, type TestSession } from "./session.ts";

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
		parallel: { cmdlet: "`ForEach-Object -Parallel`", command: "'x','y','z' | ForEach-Object -Parallel { pi tools probe --n 1 --s $_ }" },
	},
	{
		name: "Windows PowerShell 5.1",
		skip: !WINDOWS && "the powershell tool is Windows only",
		executable: "powershell.exe",
		hidePwsh: true,
		parallel: {
			cmdlet: "`Start-Job` and `Receive-Job -Wait`. A job starts in Documents, so begin its script block with `Set-Location -LiteralPath $using:PWD`",
			command: [
				"$jobs = 'x','y','z' | ForEach-Object { Start-Job -ScriptBlock { param($s) Set-Location -LiteralPath $using:PWD; pi tools probe --n 1 --s $s } -ArgumentList $_ }",
				"$jobs | Receive-Job -Wait -AutoRemoveJob",
			].join("\n"),
		},
	},
];

interface ToolCallRecord {
	readonly toolName: string;
	readonly toolCallId: string;
	readonly parentToolCallId: string | undefined;
	readonly input: unknown;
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
				toolCalls.push({ toolName: event.toolName, toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId, input: event.input });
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

		test("requests declare powershell alone, and pi tools --list works through it", async () => {
			const { declared, output, isError } = await powershell("pi tools --list");
			assert.equal(isError, false, output);
			assert.deepEqual([...declared.keys()], ["powershell"]);
			assert.deepEqual(testSession.session.getActiveToolNames().sort(), ["edit", "powershell", "probe", "read", "write"]);
			const names = output.trim().split(/\r?\n/).map((line) => line.split(/\s+/, 1)[0]);
			assert.deepEqual(names, ["probe"]);
		});

		test("the powershell description carries the Shellmode section in PowerShell syntax", async () => {
			const description = (await testSession.declarations()).get("powershell")?.description ?? "";
			assert.match(description, /^Execute a PowerShell command/);
			assert.match(description, /\n\nThis shell has a `pi` command/);
			assert.match(description, /`\$LASTEXITCODE` holds the exit code/);
			assert.ok(description.includes(`- Run independent calls in parallel with ${edition.parallel.cmdlet}.\n`), description);
			assert.match(description, /\n {2}- probe --n <int> \[--s <str>\] \[--x <num>\]: Echo the arguments as JSON\.$/);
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
			const { output, isError } = await powershell(`pi tools probe --n 1 --s '${value}'`);
			assert.equal(isError, false, output);
			assert.deepEqual(JSON.parse(output), { n: 1, s: value });
		});

		test("an integer flag parses, and numbers PowerShell would convert reach string flags as typed", async () => {
			const { output, isError } = await powershell("pi tools probe --n 42 --s 1.50 --x 0.25; pi tools probe --n 7 --s 0x10; pi tools probe --n 1 --s=007");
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
					`pi tools probe --n 1 > $null; "ok=$LASTEXITCODE"`,
					`pi tools probe --n 1 --s fail 2> $null; "failed=$LASTEXITCODE"`,
					`pi tools probe --nope 1 2> $null; "usage=$LASTEXITCODE"`,
				].join("\n"),
			);
			assert.match(output, /ok=0\r?\nfailed=1\r?\nusage=2/);
			// A process that outlives the call finds the bridge closed.
			const late = `Start-Sleep 1; pi tools probe --n 1; "late=$LASTEXITCODE" | Set-Content late.log`;
			const encoded = Buffer.from(late, "utf16le").toString("base64");
			const started = await powershell(
				`Start-Process -WindowStyle Hidden -WorkingDirectory $PWD -FilePath (Get-Process -Id $PID).Path -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'`,
			);
			assert.equal(started.isError, false, started.output);
			assert.equal((await waitForFile(join(cwd, "late.log"), 20_000)).trim(), "late=3");
		});

		test("a here-string piped to pi tools <tool> - reaches the tool as JSON, with non-ASCII text and quotes intact", async () => {
			const s = String.raw`é 한글 日本 re = /\d+\\/ $HOME "q" 'single'`;
			const { output, isError } = await powershell(["@'", JSON.stringify({ n: 1, s }, null, 2), "'@ | pi tools probe -"].join("\n"));
			assert.equal(isError, false, output);
			assert.deepEqual(JSON.parse(output), { n: 1, s });
		});

		test("Pi's PowerShell command line carries a 20,000-character command intact", async () => {
			const unit = String.raw`C:\a\\b "dq" 'sq' é 한글 `;
			const text = unit.repeat(Math.ceil(20_000 / unit.length)).slice(0, 20_000);
			const command = ["@'", JSON.stringify({ n: 1, s: text }), "'@ | pi tools probe - > $null"].join("\n");
			assert.ok(command.length > 20_000);
			const before = toolCalls.length;
			const { output, isError } = await powershell(command);
			assert.equal(isError, false, output);
			const probed = toolCalls.slice(before).filter((call) => call.toolName === "probe");
			assert.deepEqual(probed.map((call) => call.input), [{ n: 1, s: text }]);
		});

		test("Pi's subcommands and other flags reach the next pi on PATH, with their arguments, stdin and exit code", async () => {
			await mkdir(join(cwd, "stub"), { recursive: true });
			// Prints its arguments, then its stdin for install, and exits 7.
			await writeFile(join(cwd, "stub", "pi.cmd"), '@echo off\r\necho %*\r\nif "%~1"=="install" findstr "^"\r\nexit /b 7\r\n');
			const { output, isError } = await powershell(
				[
					// The stub comes after the command's own directory, and before any real pi.
					"$env:Path = (Split-Path (Get-Command pi -CommandType ExternalScript).Source) + ';' + (Join-Path $PWD stub) + ';' + $env:Path",
					"'in' | pi install npm:x --local; \"exit=$LASTEXITCODE\"",
					"pi --version; \"exit=$LASTEXITCODE\"",
					"pi zappier 2>&1 | ForEach-Object { \"$_\" }; \"exit=$LASTEXITCODE\"",
				].join("\n"),
			);
			assert.equal(isError, false, output);
			assert.deepEqual(output.trim().split(/\r?\n/), ["install npm:x --local", "in", "exit=7", "--version", "exit=7", 'unknown group "zappier"', "Groups: tools", "exit=2"]);
		});

		test("with no other pi on PATH, a word for Pi's CLI exits 2", async () => {
			const { output } = await powershell(
				"$env:Path = Split-Path (Get-Command pi -CommandType ExternalScript).Source; pi install 2>&1 | ForEach-Object { \"$_\" }; \"exit=$LASTEXITCODE\"",
			);
			assert.deepEqual(output.trim().split(/\r?\n/), ["pi: pi install goes to Pi's CLI, and no other pi is on PATH", "exit=2"]);
		});

		test("the section's parallel form runs nested calls in parallel under the powershell call, from another directory", async () => {
			const before = toolCalls.length;
			// Brackets are wildcards to a plain Set-Location, and common in route folders such as app/[id].
			const enter = "New-Item -ItemType Directory -Path 'par[1]' | Out-Null; Set-Location -LiteralPath 'par[1]'";
			const { id, output, isError } = await powershell(`${enter}\n${edition.parallel.command}`);
			assert.equal(isError, false, output);
			assert.deepEqual(output.trim().split(/\r?\n/).map((line) => JSON.parse(line).s).sort(), ["x", "y", "z"]);
			const nested = toolCalls.slice(before).filter((call) => call.toolName === "probe");
			assert.equal(nested.length, 3);
			for (const call of nested) assert.equal(call.parentToolCallId, id);
		});
	});

	describe(`an MCP server in ${edition.name}`, { skip: edition.skip }, () => {
		let testSession: TestSession;
		let logDir: string;
		let first: ShellResult;
		let restore = async () => {};

		before(async () => {
			if (edition.hidePwsh) restore = await hidePwsh();
			logDir = await mkdtemp(join(tmpdir(), "shellmode-mcp-"));
			testSession = await openSession({
				extensionFactories: [createShellmodeExtension(), createCodemodeExtension(), mcpServer("demo", "codemode"), mcpExtension(join(logDir, "mcp.log"))],
				tools: ["+powershell", "-bash"],
			});
			await testSession.session.bindExtensions({});
			first = await testSession.run("powershell", "pi demo upper --text hi");
		});

		after(async () => {
			await testSession?.dispose();
			await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
			await restore();
		});

		test("runs the server's tools with flags and with a here-string on stdin, and lists them", async () => {
			assert.equal(first.isError, false, first.output);
			assert.equal(first.output.trim(), "HI");
			const piped = await testSession.run("powershell", ["@'", JSON.stringify({ text: "é 한글 \\ 'q'" }), "'@ | pi demo upper -"].join("\n"));
			assert.equal(piped.isError, false, piped.output);
			assert.equal(piped.output.trim(), "É 한글 \\ 'Q'");
			const list = await testSession.run("powershell", 'pi demo --list; pi demo nosuch 2> $null; "usage=$LASTEXITCODE"');
			assert.deepEqual(list.output.trim().split(/\r?\n/), ["echo --text <str>: Echo text back", "upper --text <str>: Upper-case text", "usage=2"]);
		});
	});
}

describe("MCP servers in PowerShell", { skip: !WINDOWS && "the powershell tool is Windows only" }, () => {
	let logDir: string;

	before(async () => {
		logDir = await mkdtemp(join(tmpdir(), "shellmode-mcp-"));
	});

	after(async () => {
		await rm(logDir, { recursive: true, force: true, maxRetries: 5 });
	});

	test("a bash that Pi cannot find leaves them working in PowerShell", async () => {
		const testSession = await openSession({
			extensionFactories: [createShellmodeExtension(), createToolSearchExtension(), mcpServer("demo", "deferred"), mcpExtension(join(logDir, "demo.log"))],
			tools: ["+powershell"],
			shellPath: join(logDir, "no-such-bash.exe"),
		});
		try {
			await testSession.session.bindExtensions({});
			const { output, isError } = await testSession.run("powershell", "pi demo upper --text hi");
			assert.equal(isError, false, output);
			assert.equal(output.trim(), "HI");
		} finally {
			await testSession.dispose();
		}
	});
});

describe("bash and powershell both selected", { skip: !WINDOWS && "the powershell tool is Windows only" }, () => {
	let testSession: TestSession;

	before(async () => {
		testSession = await openSession({ extensionFactories: [createShellmodeExtension(), probeTool], tools: ["+powershell"] });
	});

	after(async () => {
		await testSession?.dispose();
	});

	test("requests declare both shells, each with its own Shellmode section, and pi works in both", async () => {
		const declared = await testSession.declarations();
		assert.deepEqual([...declared.keys()].sort(), ["bash", "powershell"]);
		const bash = declared.get("bash")?.description ?? "";
		const powershell = declared.get("powershell")?.description ?? "";
		assert.match(bash, /\n\nThis shell has .*\n[^]*^- Run independent calls in parallel with `&` and `wait`/m);
		assert.match(powershell, /\n\nThis shell has .*\n[^]*^- A here-string piped to `pi <group> <tool> -`/m);
		for (const shell of ["bash", "powershell"] as const) {
			const { output, isError } = await testSession.run(shell, "pi tools probe --n 1");
			assert.equal(isError, false, `${shell}: ${output}`);
			assert.equal(output.trim(), '{"n":1}', shell);
		}
	});

	test("bash output keeps its escapes, and the command starts on line 1", async () => {
		const { output, isError } = await testSession.run("bash", String.raw`printf '\033[7m%s\033[0m\n' "$LINENO"`);
		assert.equal(isError, false, output);
		assert.equal(output, "\x1b[7m1\x1b[0m\n");
	});
});
