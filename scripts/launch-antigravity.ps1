[CmdletBinding()]
param(
    [int]$Port = 18787,
    [int]$BridgePort = 18797,
    [switch]$Cli,
    [switch]$Restart,
    [string]$Upstream = "https://daily-cloudcode-pa.googleapis.com",
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$PassThruArgs
)

$ErrorActionPreference = "Stop"
$PluginRoot = Split-Path -Parent $PSScriptRoot
$DataDir = if ($env:BILI_PLUGIN_DATA) { $env:BILI_PLUGIN_DATA } else { Join-Path $PluginRoot ".data" }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

function Test-ProxyHealth {
    param([string]$Origin, [int]$TimeoutSec = 2)
    try {
        $resp = Invoke-RestMethod -Uri "$Origin/__bili/health" -TimeoutSec $TimeoutSec -ErrorAction Stop
        if ($resp.ok -eq $true) { return $resp }
    } catch {}
    return $null
}

function Test-BridgeHealth {
    param([string]$Origin, [int]$TimeoutSec = 2)
    try {
        $resp = Invoke-RestMethod -Uri "$Origin/__bili_bridge/health" -TimeoutSec $TimeoutSec -ErrorAction Stop
        if ($resp.ok -eq $true) { return $resp }
    } catch {}
    return $null
}

function Find-AntigravityDesktop {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"),
        (Join-Path $env:LOCALAPPDATA "antigravity\Antigravity.exe")
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

function Find-AgyCli {
    $cmd = Get-Command "agy" -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $fallback = Join-Path $env:LOCALAPPDATA "agy\bin\agy.exe"
    if (Test-Path $fallback) { return $fallback }
    return $null
}

$NodeExe = (Get-Command "node" -ErrorAction Stop).Source

# 0. Determine real upstream (never point bridge at a loopback bridge URL to avoid loops)
$EffectiveUpstream = $Upstream.TrimEnd("/")
if ($env:CLOUD_CODE_URL -and $env:CLOUD_CODE_URL.Trim()) {
    $cur = $env:CLOUD_CODE_URL.Trim()
    if ($cur -match "/bili/(.+)$") {
        $inner = $Matches[1].TrimEnd("/")
        if ($inner -notmatch "^https?://(127\.0\.0\.1|localhost)(:|/|$)") {
            $EffectiveUpstream = $inner
        }
    } elseif ($cur -notmatch "^https?://(127\.0\.0\.1|localhost)(:|/|$)") {
        $EffectiveUpstream = $cur.TrimEnd("/")
    }
}

# 1. Sync 1M Antigravity Gemini model windows into billion-context.json
$ModelsSyncScript = Join-Path $PluginRoot "server\antigravity-models.mjs"
if (Test-Path $ModelsSyncScript) {
    & $NodeExe $ModelsSyncScript --bridge-port "$BridgePort" --upstream "$EffectiveUpstream" | Out-Null
}

# 2. Ensure v1internal compatibility bridge is running on 127.0.0.1:$BridgePort
$BridgeOrigin = "http://127.0.0.1:$BridgePort"
$bh = Test-BridgeHealth -Origin $BridgeOrigin -TimeoutSec 1
if ($bh) {
    Write-Host "[billion-context] Attached to running v1internal bridge at $BridgeOrigin -> $($bh.upstream)"
} else {
    $BridgeScript = Join-Path $PluginRoot "server\v1internal-bridge.mjs"
    if (-not (Test-Path $BridgeScript)) {
        throw "v1internal bridge script not found at $BridgeScript"
    }
    $BridgeOut = Join-Path $DataDir "launcher-bridge.out.log"
    $BridgeErr = Join-Path $DataDir "launcher-bridge.err.log"
    Write-Host "[billion-context] Starting v1internal bridge at $BridgeOrigin -> $EffectiveUpstream ..."
    $bProc = Start-Process -FilePath $NodeExe `
        -ArgumentList @("`"$BridgeScript`"", "--port", "$BridgePort", "--upstream", "`"$EffectiveUpstream`"", "--data-dir", "`"$DataDir`"") `
        -WorkingDirectory $PluginRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $BridgeOut `
        -RedirectStandardError $BridgeErr `
        -PassThru

    $bDeadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $bDeadline) {
        if ($bProc.HasExited) {
            throw "v1internal bridge exited early (code $($bProc.ExitCode)). Check $BridgeErr"
        }
        $bh = Test-BridgeHealth -Origin $BridgeOrigin -TimeoutSec 1
        if ($bh) { break }
        Start-Sleep -Milliseconds 150
    }
    if (-not $bh) {
        throw "Timed out waiting for v1internal bridge health at $BridgeOrigin. Check $BridgeErr"
    }
    @{
        origin    = $BridgeOrigin
        port      = $BridgePort
        pid       = $bProc.Id
        upstream  = $EffectiveUpstream
        ownedBy   = "launcher"
        startedAt = (Get-Date).ToString("o")
    } | ConvertTo-Json | Set-Content -Path (Join-Path $DataDir "bridge-state.json") -Encoding UTF8
    Write-Host "[billion-context] v1internal bridge ready at $BridgeOrigin (pid $($bProc.Id))"
}

# 3. Discover or start local billion-context proxy
$ProxyOrigin = $null
$AttachedHealth = $null
foreach ($cand in @("http://127.0.0.1:$Port", "http://127.0.0.1:8787")) {
    $h = Test-ProxyHealth -Origin $cand -TimeoutSec 1
    if ($h) {
        $ProxyOrigin = $cand
        $AttachedHealth = $h
        Write-Host "[billion-context] Attached to running proxy at $ProxyOrigin (v$($h.version))"
        try { Invoke-RestMethod -Method Post -Uri "$ProxyOrigin/__bili/config/reload" -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null } catch {}
        break
    }
}

if (-not $ProxyOrigin) {
    $BiliEntry = Join-Path $PluginRoot "node_modules\billion-context\dist\index.js"
    if (-not (Test-Path $BiliEntry)) {
        throw "Bundled billion-context not found at $BiliEntry. Run 'npm install' in $PluginRoot."
    }
    $OutLog = Join-Path $DataDir "launcher-proxy.out.log"
    $ErrLog = Join-Path $DataDir "launcher-proxy.err.log"
    $ProxyOrigin = "http://127.0.0.1:$Port"

    Write-Host "[billion-context] Starting proxy at $ProxyOrigin ..."
    $env:ACP_AUTO_UPDATE = "0"
    $proc = Start-Process -FilePath $NodeExe `
        -ArgumentList @("`"$BiliEntry`"", "--host", "127.0.0.1", "--port", "$Port", "--no-auto-update") `
        -WorkingDirectory $PluginRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $OutLog `
        -RedirectStandardError $ErrLog `
        -PassThru

    $deadline = (Get-Date).AddSeconds(15)
    $healthy = $null
    while ((Get-Date) -lt $deadline) {
        if ($proc.HasExited) {
            throw "Proxy exited early (code $($proc.ExitCode)). Check $ErrLog"
        }
        $healthy = Test-ProxyHealth -Origin $ProxyOrigin -TimeoutSec 1
        if ($healthy) { break }
        Start-Sleep -Milliseconds 200
    }
    if (-not $healthy) {
        throw "Timed out waiting for proxy health at $ProxyOrigin. Check $ErrLog"
    }

    $stateObj = @{
        origin    = $ProxyOrigin
        port      = $Port
        pid       = $proc.Id
        ownedBy   = "launcher"
        startedAt = (Get-Date).ToString("o")
        version   = $healthy.version
    }
    $stateObj | ConvertTo-Json | Set-Content -Path (Join-Path $DataDir "proxy-state.json") -Encoding UTF8
    Write-Host "[billion-context] Proxy ready at $ProxyOrigin (pid $($proc.Id), v$($healthy.version))"
}

# 4. Route CloudCode traffic: Antigravity -> bili proxy -> v1internal-bridge -> CloudCode upstream
$RoutedUrl = "$ProxyOrigin/bili/$BridgeOrigin"
$env:CLOUD_CODE_URL = $RoutedUrl
Write-Host "[billion-context] CLOUD_CODE_URL=$RoutedUrl"

# 5. Launch target Antigravity surface
if ($Cli) {
    $agy = Find-AgyCli
    if (-not $agy) {
        throw "Antigravity CLI (agy) not found in PATH or $env:LOCALAPPDATA\agy\bin\agy.exe"
    }
    Write-Host "[billion-context] Launching agy CLI: $agy"
    & $agy @PassThruArgs
    exit $LASTEXITCODE
}

$desktop = Find-AntigravityDesktop
if (-not $desktop) {
    throw "Antigravity.exe not found under $env:LOCALAPPDATA\Programs\Antigravity"
}

$running = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue
if ($running) {
    if ($Restart) {
        Write-Host "[billion-context] Stopping running Antigravity instance(s)..."
        $running | ForEach-Object { $_.CloseMainWindow() | Out-Null }
        $waitDeadline = (Get-Date).AddSeconds(8)
        while ((Get-Date) -lt $waitDeadline -and (Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue)) {
            Start-Sleep -Milliseconds 300
        }
        $stillRunning = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue
        if ($stillRunning) {
            $stillRunning | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 500
        }
    } else {
        Write-Warning "Antigravity is already running! Electron reuses the existing main process and will NOT inherit CLOUD_CODE_URL unless closed first or launched with -Restart."
    }
}

Write-Host "[billion-context] Launching Antigravity Desktop..."
$agyProc = if ($PassThruArgs -and $PassThruArgs.Count -gt 0) {
    Start-Process -FilePath $desktop -ArgumentList $PassThruArgs -PassThru
} else {
    Start-Process -FilePath $desktop -PassThru
}
if ($agyProc -and $AttachedHealth -and $AttachedHealth.watchdog -and $AttachedHealth.watchdog.armed -eq $true) {
    try {
        $watcherBody = @{ pid = [int]$agyProc.Id } | ConvertTo-Json -Compress
        Invoke-RestMethod -Method Post -Uri "$ProxyOrigin/__bili/watcher" -ContentType "application/json" -Body $watcherBody -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null
    } catch {}
}
