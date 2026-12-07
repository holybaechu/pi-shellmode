// The command's shims, which each shell call finds first on PATH: `<name>` for sh, and `<name>.ps1`, which PowerShell
// finds before the extensionless `<name>`. Each hands Pi's own subcommands and other flags to the next program of its
// name on PATH, and everything else to the dispatcher.
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWN_FLAGS, PI_SUBCOMMANDS } from "./command.ts";

/**
 * Writes the shims for the command `name` to a new directory, and returns it. The directory's path is in long form,
 * as PowerShell gives a script's own directory, so that a shim tells its own directory from the others on PATH.
 */
export function writeShims(name: string): string {
	const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "shellmode-bin-"));
	writeFileSync(join(dir, name), sh(name));
	chmodSync(join(dir, name), 0o755);
	writeFileSync(join(dir, `${name}.ps1`), ps1(name));
	return dir;
}

/** `words` as PowerShell's single-quoted strings, separated by commas. */
function psList(words: readonly string[]): string {
	return words.map((word) => `'${word}'`).join(", ");
}

function sh(name: string): string {
	return `#!/bin/sh
# Shellmode: run a Pi tool from inside Pi's bash tool. See README.md.
case $1 in
${[...OWN_FLAGS, "-"].join(" | ")}) ;;
-* | ${PI_SUBCOMMANDS.join(" | ")})
	here=\${0%/*}
	set -f
	IFS=:
	for dir in $PATH; do
		[ "\${dir:-.}" = "$here" ] && continue
		[ -f "\${dir:-.}/${name}" ] && [ -x "\${dir:-.}/${name}" ] && exec "\${dir:-.}/${name}" "$@"
	done
	printf '%s\\n' "${name}: ${name} $1 goes to Pi's CLI, and no other ${name} is on PATH" >&2
	exit 2
	;;
esac
# Git Bash would rewrite path-like arguments ("// x" becomes "/ x").
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
exec "$SHELLMODE_NODE" "$SHELLMODE_DISPATCHER" ${name} "$@"
`;
}

function ps1(name: string): string {
	return `# Shellmode: run a Pi tool from inside Pi's powershell tool. See README.md.
# A [string] cast keeps a bare number such as 1.50 or 0x10 as typed, where "$_" would print 1.5 or 16.
$first = [string]$args[0]
if ($first -cnotin ${psList([...OWN_FLAGS, "-"])} -and ($first.StartsWith('-') -or $first -cin ${psList(PI_SUBCOMMANDS)})) {
	# PowerShell lists extensionless files too, which Windows cannot run.
	$next = Get-Command -Name '${name}' -CommandType Application, ExternalScript -All -ErrorAction Ignore |
		Where-Object { $_.Extension -and (Split-Path -Parent $_.Source) -ne $PSScriptRoot } | Select-Object -First 1
	if (-not $next) {
		[Console]::Error.WriteLine("${name}: ${name} $first goes to Pi's CLI, and no other ${name} is on PATH")
		exit 2
	}
	if ($MyInvocation.ExpectingInput) { $input | & $next.Source @args } else { & $next.Source @args }
	exit $LASTEXITCODE
}
# The request goes to the dispatcher as a UTF-8 JSON file, because Windows PowerShell 5.1 drops embedded double
# quotes from native arguments and pipes text to native programs in the console code page with a CRLF added.
$request = @{ command = '${name}'; argv = [string[]]$args }
# Each piped line ends in a newline, as Set-Content writes it and as a bash heredoc reads.
if ($MyInvocation.ExpectingInput) { $request.stdin = -join @($input | ForEach-Object { "$_\`n" }) }
$file = Join-Path ([IO.Path]::GetTempPath()) "shellmode-$([guid]::NewGuid().ToString('N')).json"
[IO.File]::WriteAllText($file, (ConvertTo-Json $request -Compress), (New-Object Text.UTF8Encoding $false))
try {
	& $env:SHELLMODE_NODE $env:SHELLMODE_DISPATCHER --request-file $file
	$code = $LASTEXITCODE
} finally {
	Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
}
exit $code
`;
}
