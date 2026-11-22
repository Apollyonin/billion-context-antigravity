[CmdletBinding()]
param(
    [switch]$Enable,
    [switch]$Disable,
    [switch]$Status,
    [switch]$CreateShortcut,
    [int]$Port = 18787,
    [int]$BridgePort = 18797,
    [string]$Upstream = "https://daily-cloudcode-pa.googleapis.com"
)

$ErrorActionPreference = "Stop"
$PluginRoot = Split-Path -Parent $PSScriptRoot
$DataDir = if ($env:BILI_PLUGIN_DATA) { $env:BILI_PLUGIN_DATA } else { Join-Path $PluginRoot ".data" }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$BackupFile = Join-Path $DataDir "prev-cloud-code-url.txt"
$StateFile = Join-Path $DataDir "proxy-state.json"
$BridgeStateFile = Join-Path $DataDir "bridge-state.json"
$StartupVbs = Join-Path ([Environment]::GetFolderPath("Startup")) "billion-context-proxy.vbs"
$DesktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "Antigravity (Billion Context).lnk"

function Test-ProxyHealth {
    param([string]$Origin)
    try {
        $resp = Invoke-RestMethod -Uri "$Origin/__bili/health" -TimeoutSec 2 -ErrorAction Stop
        if ($resp.ok -eq $true) { return $resp }
    } catch {}
    return $null
}

function Test-BridgeHealth {
    param([string]$Origin)
    try {
        $resp = Invoke-RestMethod -Uri "$Origin/__bili_bridge/health" -TimeoutSec 2 -ErrorAction Stop
        if ($resp.ok -eq $true) { return $resp }
    } catch {}
    return $null
}

function Test-ModelWindowsConfigured {
    param([string]$BridgeOrigin)
    $cfgFile = Join-Path $env:USERPROFILE ".config\billion-context\billion-context.json"
    if (-not (Test-Path $cfgFile)) { return $false }
    try {
        $cfg = Get-Content $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $ctx = $cfg.providers.$BridgeOrigin.models.'gemini-4-neon-xhigh'.context
        return ($ctx -ge 1000000)
    } catch {
        return $false
    }
}

if (-not $Enable -and -not $Disable -and -not $CreateShortcut) {
    $Status = $true
}

if ($Status) {
    $userUrl = [Environment]::GetEnvironmentVariable("CLOUD_CODE_URL", "User")
    $procUrl = $env:CLOUD_CODE_URL
    $hLane = Test-ProxyHealth "http://127.0.0.1:$Port"
    $hDefault = Test-ProxyHealth "http://127.0.0.1:8787"
    $bridgeOrigin = "http://127.0.0.1:$BridgePort"
    $hBridge = Test-BridgeHealth $bridgeOrigin
    $winConfigured = Test-ModelWindowsConfigured $bridgeOrigin
    $agyRunning = @(Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue).Count

    Write-Host "=== Billion Context Routing Status ==="
    Write-Host "User CLOUD_CODE_URL    : $(if ($userUrl) { $userUrl } else { '(unset)' })"
    Write-Host "Process CLOUD_CODE_URL : $(if ($procUrl) { $procUrl } else { '(unset)' })"
    Write-Host "Proxy ($Port)          : $(if ($hLane) { "UP v$($hLane.version)" } else { 'DOWN' })"
    Write-Host "Proxy (8787)           : $(if ($hDefault) { "UP v$($hDefault.version)" } else { 'DOWN' })"
    Write-Host "v1internal Bridge      : $(if ($hBridge) { "UP ($bridgeOrigin -> $($hBridge.upstream), repaired=$($hBridge.stats.repairedSideCalls))" } else { 'DOWN' })"
    Write-Host "1M Model Windows       : $(if ($winConfigured) { 'CONFIGURED (1,048,576)' } else { 'MISSING' })"
    Write-Host "Startup VBS            : $(if (Test-Path $StartupVbs) { $StartupVbs } else { '(not installed)' })"
    Write-Host "Desktop Shortcut       : $(if (Test-Path $DesktopShortcut) { $DesktopShortcut } else { '(not created)' })"
    Write-Host "Antigravity Processes  : $agyRunning"
    exit 0
}

if ($CreateShortcut) {
    $LaunchPs1 = Join-Path $PSScriptRoot "launch-antigravity.ps1"
    $AgyExe = Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"
    $WshShell = New-Object -ComObject WScript.Shell
    $Shortcut = $WshShell.CreateShortcut($DesktopShortcut)
    $Shortcut.TargetPath = "powershell.exe"
    $Shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$LaunchPs1`""
    $Shortcut.WorkingDirectory = $PluginRoot
    $Shortcut.Description = "Launch Antigravity routed through Billion Context compression proxy"
    if (Test-Path $AgyExe) {
        $Shortcut.IconLocation = "$AgyExe,0"
    }
    $Shortcut.Save()
    Write-Host "[billion-context] Created Desktop shortcut: $DesktopShortcut"
}

if ($Enable) {
    $BiliEntry = Join-Path $PluginRoot "node_modules\billion-context\dist\index.js"
    $BridgeScript = Join-Path $PluginRoot "server\v1internal-bridge.mjs"
    $ModelsSyncScript = Join-Path $PluginRoot "server\antigravity-models.mjs"
    if (-not (Test-Path $BiliEntry)) {
        throw "Bundled billion-context not found at $BiliEntry. Run 'npm install' in $PluginRoot."
    }
    if (-not (Test-Path $BridgeScript)) {
        throw "v1internal bridge script not found at $BridgeScript."
    }
    $NodeExe = (Get-Command "node" -ErrorAction Stop).Source
    $ProxyOrigin = "http://127.0.0.1:$Port"
    $BridgeOrigin = "http://127.0.0.1:$BridgePort"

    # Determine real upstream (preserve non-bili custom URL; never wrap loopback bridge onto itself)
    $prevUserUrl = [Environment]::GetEnvironmentVariable("CLOUD_CODE_URL", "User")
    $EffectiveUpstream = $Upstream.TrimEnd("/")
    if ($prevUserUrl -and $prevUserUrl.Trim() -and -not $prevUserUrl.Contains("/bili/")) {
        Set-Content -Path $BackupFile -Value $prevUserUrl.Trim() -Encoding UTF8
        if ($prevUserUrl.Trim() -notmatch "^https?://(127\.0\.0\.1|localhost)(:|/|$)") {
            $EffectiveUpstream = $prevUserUrl.Trim().TrimEnd("/")
        }
    } elseif ($prevUserUrl -and $prevUserUrl -match "/bili/(.+)$") {
        $inner = $Matches[1].TrimEnd("/")
        if ($inner -notmatch "^https?://(127\.0\.0\.1|localhost)(:|/|$)") {
            $EffectiveUpstream = $inner
        }
    }

    # 1. Sync 1M Gemini 4 model windows into ~/.config/billion-context/billion-context.json
    if (Test-Path $ModelsSyncScript) {
        & $NodeExe $ModelsSyncScript --bridge-port "$BridgePort" --upstream "$EffectiveUpstream" | Out-Null
    }

    # 2. Ensure v1internal bridge is running on $BridgePort
    $bh = Test-BridgeHealth $BridgeOrigin
    if (-not $bh) {
        $BridgeOut = Join-Path $DataDir "startup-bridge.out.log"
        $BridgeErr = Join-Path $DataDir "startup-bridge.err.log"
        $bProc = Start-Process -FilePath $NodeExe `
            -ArgumentList @("`"$BridgeScript`"", "--port", "$BridgePort", "--upstream", "`"$EffectiveUpstream`"", "--data-dir", "`"$DataDir`"") `
            -WorkingDirectory $PluginRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $BridgeOut `
            -RedirectStandardError $BridgeErr `
            -PassThru
        $bDeadline = (Get-Date).AddSeconds(10)
        while ((Get-Date) -lt $bDeadline) {
            $bh = Test-BridgeHealth $BridgeOrigin
            if ($bh) { break }
            Start-Sleep -Milliseconds 150
        }
        if (-not $bh) {
            throw "Failed to start v1internal bridge on $BridgeOrigin. Check $BridgeErr"
        }
        @{
            origin    = $BridgeOrigin
            port      = $BridgePort
            pid       = $bProc.Id
            upstream  = $EffectiveUpstream
            ownedBy   = "startup"
            startedAt = (Get-Date).ToString("o")
        } | ConvertTo-Json | Set-Content -Path $BridgeStateFile -Encoding UTF8
    }

    # 3. Ensure bili proxy is running on $Port
    $h = Test-ProxyHealth $ProxyOrigin
    if ($h) {
        try { Invoke-RestMethod -Method Post -Uri "$ProxyOrigin/__bili/config/reload" -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null } catch {}
    } else {
        $OutLog = Join-Path $DataDir "startup-proxy.out.log"
        $ErrLog = Join-Path $DataDir "startup-proxy.err.log"
        $env:ACP_AUTO_UPDATE = "0"
        $proc = Start-Process -FilePath $NodeExe `
            -ArgumentList @("`"$BiliEntry`"", "--host", "127.0.0.1", "--port", "$Port", "--no-auto-update") `
            -WorkingDirectory $PluginRoot `
            -WindowStyle Hidden `
            -RedirectStandardOutput $OutLog `
            -RedirectStandardError $ErrLog `
            -PassThru
        $deadline = (Get-Date).AddSeconds(15)
        while ((Get-Date) -lt $deadline) {
            $h = Test-ProxyHealth $ProxyOrigin
            if ($h) { break }
            Start-Sleep -Milliseconds 200
        }
        if (-not $h) {
            throw "Failed to start proxy on $ProxyOrigin. Check $ErrLog"
        }
        @{
            origin    = $ProxyOrigin
            port      = $Port
            pid       = $proc.Id
            ownedBy   = "startup"
            startedAt = (Get-Date).ToString("o")
            version   = $h.version
        } | ConvertTo-Json | Set-Content -Path $StateFile -Encoding UTF8
    }

    # 4. Install hidden Startup launcher (.vbs) starting both bridge and proxy on Windows logon
    $bridgeCmdEsc = "`"`"$NodeExe`"`" `"`"$BridgeScript`"`" --port $BridgePort --upstream `"`"$EffectiveUpstream`"`" --data-dir `"`"$DataDir`"`""
    $proxyCmdEsc = "`"`"$NodeExe`"`" `"`"$BiliEntry`"`" --host 127.0.0.1 --port $Port --no-auto-update"
    $vbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
Set Env = WshShell.Environment("PROCESS")
Env("ACP_AUTO_UPDATE") = "0"
WshShell.CurrentDirectory = "$PluginRoot"
WshShell.Run $bridgeCmdEsc, 0, False
WshShell.Run $proxyCmdEsc, 0, False
"@
    Set-Content -Path $StartupVbs -Value $vbsContent -Encoding ASCII

    # 5. Point User CLOUD_CODE_URL to proxy -> v1internal bridge
    $TargetUrl = "$ProxyOrigin/bili/$BridgeOrigin"
    [Environment]::SetEnvironmentVariable("CLOUD_CODE_URL", $TargetUrl, "User")

    Write-Host "[billion-context] Persistent routing ENABLED:"
    Write-Host "  v1internal Bridge : $BridgeOrigin -> $EffectiveUpstream"
    Write-Host "  Proxy             : $ProxyOrigin (v$($h.version))"
    Write-Host "  Startup VBS       : $StartupVbs"
    Write-Host "  User Env          : CLOUD_CODE_URL=$TargetUrl"
    Write-Host ""
    Write-Host "Next step: Fully quit and relaunch Antigravity Desktop once so it inherits CLOUD_CODE_URL."
}

if ($Disable) {
    # 1. Restore or remove User CLOUD_CODE_URL
    if (Test-Path $BackupFile) {
        $prev = (Get-Content -Path $BackupFile -Raw -Encoding UTF8).Trim()
        [Environment]::SetEnvironmentVariable("CLOUD_CODE_URL", $(if ($prev) { $prev } else { $null }), "User")
        Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
        Write-Host "[billion-context] Restored previous User CLOUD_CODE_URL: $prev"
    } else {
        [Environment]::SetEnvironmentVariable("CLOUD_CODE_URL", $null, "User")
        Write-Host "[billion-context] Removed User CLOUD_CODE_URL."
    }

    # 2. Remove Startup VBS
    if (Test-Path $StartupVbs) {
        Remove-Item $StartupVbs -Force -ErrorAction SilentlyContinue
        Write-Host "[billion-context] Removed Startup launcher: $StartupVbs"
    }

    # 3. Stop startup/launcher-owned proxy if tracked
    if (Test-Path $StateFile) {
        try {
            $st = Get-Content $StateFile -Raw | ConvertFrom-Json
            if ($st.ownedBy -in @("startup", "launcher") -and $st.pid) {
                if ($st.origin) {
                    try { Invoke-RestMethod -Method Post -Uri "$($st.origin)/__bili/shutdown" -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null } catch {}
                }
                Stop-Process -Id ([int]$st.pid) -ErrorAction SilentlyContinue
                Remove-Item $StateFile -Force -ErrorAction SilentlyContinue
                Write-Host "[billion-context] Stopped managed proxy (pid $($st.pid))."
            }
        } catch {}
    }

    # 4. Stop startup/launcher-owned v1internal bridge if tracked
    if (Test-Path $BridgeStateFile) {
        try {
            $bst = Get-Content $BridgeStateFile -Raw | ConvertFrom-Json
            if ($bst.ownedBy -in @("startup", "launcher") -and $bst.pid) {
                Stop-Process -Id ([int]$bst.pid) -ErrorAction SilentlyContinue
                Remove-Item $BridgeStateFile -Force -ErrorAction SilentlyContinue
                Write-Host "[billion-context] Stopped v1internal bridge (pid $($bst.pid))."
            }
        } catch {}
    }

    Write-Host "[billion-context] Persistent routing DISABLED. Restart Antigravity to resume direct upstream connections."
}
