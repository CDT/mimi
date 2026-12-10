$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$settings = Get-Content -LiteralPath (Join-Path $projectRoot 'config\connection.json') -Raw | ConvertFrom-Json
$knownHosts = Join-Path $projectRoot 'config\mi3-known-hosts'
$identity = Join-Path $env:USERPROFILE '.ssh\mi3_debian'
$target = $settings.username + '@' + $settings.host

Push-Location -LiteralPath $projectRoot
try {
    $remoteStage = @(& (Join-Path $PSScriptRoot 'connect.ps1') -Command 'mktemp -d /home/diy/mi3-monitor-upload-XXXXXX')
    if ($LASTEXITCODE -ne 0 -or $remoteStage.Count -ne 1 -or $remoteStage[0] -cnotmatch '^/home/diy/mi3-monitor-upload-[A-Za-z0-9]{6}$') {
        throw 'Could not prepare the upload directory.'
    }
    $upload = $remoteStage[0]
    $scpArgs = @('-i', $identity, '-P', [string]$settings.ssh_port,
        '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', 'HostKeyAlias=mi3-debian', '-o', ('UserKnownHostsFile=' + $knownHosts),
        '-o', 'ConnectTimeout=10', '-r', 'backend', 'public', 'deploy',
        ($target + ':' + $upload + '/'))
    & scp.exe @scpArgs
    if ($LASTEXITCODE -ne 0) { throw 'Upload failed.' }
    & (Join-Path $PSScriptRoot 'connect.ps1') -Command "sudo -n sh $upload/deploy/deploy.sh"
    if ($LASTEXITCODE -ne 0) { throw 'Deployment failed.' }
    & (Join-Path $PSScriptRoot 'connect.ps1') -Command "rm -rf -- $upload"
    if ($LASTEXITCODE -ne 0) { Write-Warning "The staging directory could not be removed: $upload" }
} finally {
    Pop-Location
}
