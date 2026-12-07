# Shellmode: run a Pi tool from inside Pi's powershell tool. See README.md.
# A namespace's command is a copy of this file under its own name, so the file's name is the command.
# The request goes to the dispatcher as a UTF-8 JSON file, because Windows PowerShell 5.1 drops embedded double
# quotes from native arguments and pipes text to native programs in the console code page with a CRLF added.
# A [string] cast keeps a bare number such as 1.50 or 0x10 as typed, where "$_" would print 1.5 or 16.
$request = @{ command = [IO.Path]::GetFileNameWithoutExtension($PSCommandPath); argv = [string[]]$args }
# Each piped line ends in a newline, as Set-Content writes it and as a bash heredoc reads.
if ($MyInvocation.ExpectingInput) { $request.stdin = -join @($input | ForEach-Object { "$_`n" }) }
$file = Join-Path ([IO.Path]::GetTempPath()) "shellmode-$([guid]::NewGuid().ToString('N')).json"
[IO.File]::WriteAllText($file, (ConvertTo-Json $request -Compress), (New-Object Text.UTF8Encoding $false))
try {
	& $env:SHELLMODE_NODE $env:SHELLMODE_DISPATCHER --request-file $file
	$code = $LASTEXITCODE
} finally {
	Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
}
exit $code
