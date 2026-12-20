# Without -Deploy this only validates the local public configuration.
[CmdletBinding()]
param([switch]$Deploy)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$systemNode = Get-Command node.exe -ErrorAction SilentlyContinue
$bundled = Join-Path $HOME '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
$node = $null
foreach ($candidate in @($systemNode.Source, $bundled)) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
        $version = [version](& $candidate -p 'process.versions.node')
        if ($version -ge [version]'22.19.0') { $node = $candidate; break }
    }
}
if (-not $node) { throw 'Install Node.js 24 and run npm ci first.' }

function Read-WaystoneToken([string]$Prompt) {
    $secret = Read-Host -Prompt $Prompt -AsSecureString
    try {
        $token = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
        if (-not $token) { throw 'Missing token. Deployment cancelled.' }
        return $token
    } finally {
        $secret.Dispose()
    }
}

$start = $null
Push-Location -LiteralPath $root
try {
    if (-not (Test-Path -LiteralPath 'node_modules\wrangler\bin\wrangler.js')) {
        throw 'Install project dependencies with npm ci first.'
    }
    & $node 'scripts/deploy.mjs' '--check-config'
    if ($LASTEXITCODE -ne 0) { throw 'Check waystone.local.json and wrangler.jsonc using docs/discord-setup.md.' }
    if (-not $Deploy) { return }

    $account = (Read-Host 'Cloudflare Account ID for the dedicated Workers Free account').Trim()
    if ($account -cnotmatch '^[0-9a-f]{32}$') { throw 'Invalid account ID. Deployment cancelled.' }
    $worker = (Get-Content -LiteralPath 'wrangler.jsonc' -Raw | ConvertFrom-Json).name
    Write-Host "This will publish $worker on account $account. Verify Workers Free in the dashboard."
    if ((Read-Host 'Type FREE to confirm the plan and publish') -cne 'FREE') {
        Write-Host 'Deployment cancelled.'
        return
    }

    # Give credentials only to the release process, never to the user's shell environment.
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $node
    $start.UseShellExecute = $false
    $start.WorkingDirectory = $root
    $start.Arguments = "scripts/deploy.mjs $account"
    $start.EnvironmentVariables['CLOUDFLARE_ACCOUNT_ID'] = $account
    $start.EnvironmentVariables['CLOUDFLARE_API_TOKEN'] = Read-WaystoneToken 'Workers Scripts Edit token'
    $start.EnvironmentVariables['CF_BILLING_READ_TOKEN'] = Read-WaystoneToken 'Billing Read token'
    $release = [System.Diagnostics.Process]::Start($start)
    try {
        $release.WaitForExit()
        if ($release.ExitCode -ne 0) { throw 'Deployment stopped. Check the message above.' }
    } finally {
        $release.Dispose()
    }
} finally {
    if ($null -ne $start) { $start.EnvironmentVariables.Clear() }
    Pop-Location
}
