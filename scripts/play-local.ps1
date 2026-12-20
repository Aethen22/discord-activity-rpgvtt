# Run the same local-only frontend and Worker as npm run dev.
# Prefer installed Node. Use the existing Codex runtime if the default is too old.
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
Push-Location -LiteralPath $root
try {
    if (-not (Test-Path -LiteralPath 'node_modules\wrangler\bin\wrangler.js')) {
        throw 'Install project dependencies with npm ci first.'
    }
    & $node 'node_modules\vite\bin\vite.js' build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    & $node 'node_modules\wrangler\bin\wrangler.js' dev --local --ip 127.0.0.1 --port 8787 --var LOCAL_DEV:true
    if ($LASTEXITCODE -ne 0) { throw 'Wrangler exited with an error.' }
} finally {
    Pop-Location
}
