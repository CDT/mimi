param([string]$Command, [string]$Address, [switch]$Usb)
$ErrorActionPreference = 'Stop'
$port = '22'
if ($Usb) {
    & 'D:\tools\android\platform-tools\adb.exe' -s 47814836 forward tcp:2222 tcp:22 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Connect the phone by USB, then retry.' }
    $Address = '127.0.0.1'
    $port = '2222'
} elseif (-not $Address) {
    $settings = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\config\connection.json') -Raw | ConvertFrom-Json
    $Address = $settings.host
}
$sshArgs = @('-i', (Join-Path $env:USERPROFILE '.ssh\mi3_debian'), '-p', $port,
    '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'HostKeyAlias=mi3-debian', '-o', ('UserKnownHostsFile=' + (Join-Path $PSScriptRoot '..\config\mi3-known-hosts')),
    '-o', 'ConnectTimeout=10')
if (-not $Command) { $sshArgs += '-tt' }
$sshArgs += ('diy@' + $Address)
if ($Command) { $sshArgs += $Command }
& ssh.exe @sshArgs
exit $LASTEXITCODE
