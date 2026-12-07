// Writes src/powershell-commands.json: the names that PowerShell 7 or Windows PowerShell 5.1 runs as commands, as Pi
// starts them with -NoProfile, other than the programs on PATH, which Shellmode finds itself, and the approved verbs,
// since any `<verb>-<noun>` may be a cmdlet of a module, even one installed later. Either edition's names count, so a
// server's command does not depend on which one a machine has. Run it on Windows with both editions installed, and
// again whenever Pi or PowerShell changes: `node scripts/powershell-commands.mjs`.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

// Keeps only names a Shellmode command could take: a letter, then letters, digits, `_` and `-`. Leaves out
// - keywords that PowerShell reads as a command name where a command goes, such as `else`, so a program of that name runs;
// - names led by an approved verb, which the verbs cover;
// - the modules in the user's Documents, which vary from one user to the next.
const LIST = `
$language = 'System.Management.Automation.Language'
$keywords = [Enum]::GetValues("$language.TokenKind") |
	Where-Object { ("$language.TokenTraits" -as [type])::HasTrait($_, 'Keyword') } |
	ForEach-Object { ("$language.TokenTraits" -as [type])::Text($_) } |
	Where-Object { $tokens = $null; [void](("$language.Parser" -as [type])::ParseInput($_, [ref]$tokens, [ref]$null)); -not ($tokens[0].TokenFlags -band 'CommandName') }
$userModules = [Environment]::GetFolderPath('MyDocuments')
$verbs = @((Get-Verb).Verb)
$commands = Get-Command -CommandType Alias, Function, Cmdlet |
	Where-Object { -not ($_.Module -and $_.Module.ModuleBase.StartsWith($userModules, 'OrdinalIgnoreCase')) -and $_.Name -notmatch "^($($verbs -join '|'))-" } |
	ForEach-Object Name
$commands = @(@($keywords) + @($commands) | Where-Object { $_ -cmatch '^[A-Za-z][\\w-]*$' } | Sort-Object -Unique)
ConvertTo-Json -Compress -InputObject @{ commands = $commands; verbs = $verbs }
`;

const editions = ["pwsh.exe", "powershell.exe"].map((edition) => JSON.parse(execFileSync(edition, ["-NoProfile", "-NonInteractive", "-Command", LIST], { encoding: "utf8" })));
const sorted = (key) => [...new Set(editions.flatMap((edition) => edition[key]))].sort((a, b) => a.localeCompare(b, "en"));
writeFileSync(new URL("../src/powershell-commands.json", import.meta.url), `${JSON.stringify({ commands: sorted("commands"), verbs: sorted("verbs") })}\n`);
