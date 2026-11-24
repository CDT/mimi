$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$settings = Get-Content -LiteralPath (Join-Path $projectRoot 'config\connection.json') -Raw | ConvertFrom-Json
$knownHosts = Join-Path $projectRoot 'config\mi3-known-hosts'
$identity = Join-Path $env:USERPROFILE '.ssh\mi3_debian'
$target = $settings.username + '@' + $settings.host
$upload = '/home/diy/mi3-monitor-upload'

Push-Location -LiteralPath $projectRoot
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    & (Join-Path $PSScriptRoot 'connect.ps1') -Command "mkdir -p $upload"
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the upload directory.' }
    $scpArgs = @('-i', $identity, '-P', [string]$settings.ssh_port,
        '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', 'HostKeyAlias=mi3-debian', '-o', ('UserKnownHostsFile=' + $knownHosts),
        '-o', 'ConnectTimeout=10', '-r', 'backend', 'public', 'deploy',
        ($target + ':' + $upload + '/'))
    & scp.exe @scpArgs
    if ($LASTEXITCODE -ne 0) { throw 'Upload failed.' }
    & (Join-Path $PSScriptRoot 'connect.ps1') -Command "sudo -n sh $upload/deploy/deploy.sh"
    if ($LASTEXITCODE -ne 0) { throw 'Deployment failed.' }
} finally {
    Pop-Location
}
