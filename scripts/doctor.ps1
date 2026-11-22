[CmdletBinding()]
param()

$ErrorActionPreference = "Continue"
$PluginRoot = Split-Path -Parent $PSScriptRoot
$DataDir = if ($env:BILI_PLUGIN_DATA) { $env:BILI_PLUGIN_DATA } else { Join-Path $PluginRoot ".data" }

$checks = [System.Collections.Generic.List[object]]::new()
function Add-Check($Name, $Status, $Detail) {
    $checks.Add([PSCustomObject]@{ Check = $Name; Status = $Status; Detail = $Detail })
}

# 1. Node.js
$nodeCmd = Get-Command "node" -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $ver = (& node -v).Trim()
    $major = 0
    if ($ver -match "^v(\d+)") { $major = [int]$Matches[1] }
    if ($major -ge 22) {
        Add-Check "Node.js" "PASS" "$ver ($($nodeCmd.Source))"
    } else {
        Add-Check "Node.js" "WARN" "$ver (billion-context recommends >= v22 for node:sqlite)"
    }
} else {
    Add-Check "Node.js" "FAIL" "node not found in PATH"
}

# 2. Bundled billion-context
$pkgPath = Join-Path $PluginRoot "node_modules\billion-context\package.json"
if (Test-Path $pkgPath) {
    $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
    Add-Check "billion-context" "PASS" "v$($pkg.version) (bundled)"
} else {
    Add-Check "billion-context" "FAIL" "Missing node_modules/billion-context"
}

# 3. UI bundle
$uiPath = Join-Path $PluginRoot "ui\dist\dashboard.html"
if (Test-Path $uiPath) {
    $kb = [Math]::Round((Get-Item $uiPath).Length / 1024, 1)
    Add-Check "MCP App UI" "PASS" "$kb KiB ($uiPath)"
} else {
    Add-Check "MCP App UI" "FAIL" "Missing ui/dist/dashboard.html (run npm run build:ui)"
}

# 4. Proxy health
$liveOrigin = $null
foreach ($cand in @("http://127.0.0.1:18787", "http://127.0.0.1:8787")) {
    try {
        $h = Invoke-RestMethod -Uri "$cand/__bili/health" -TimeoutSec 1 -ErrorAction Stop
        if ($h.ok -eq $true) {
            $liveOrigin = $cand
            Add-Check "Proxy Health" "PASS" "$cand (v$($h.version))"
            break
        }
    } catch {}
}
if (-not $liveOrigin) {
    Add-Check "Proxy Health" "WARN" "No proxy listening on 18787 or 8787"
}

# 5. v1internal Bridge health
$bridgeOrigin = "http://127.0.0.1:18797"
$bridgeUp = $false
try {
    $bh = Invoke-RestMethod -Uri "$bridgeOrigin/__bili_bridge/health" -TimeoutSec 1 -ErrorAction Stop
    if ($bh.ok -eq $true) {
        $bridgeUp = $true
        Add-Check "v1internal Bridge" "PASS" "$bridgeOrigin -> $($bh.upstream) (repaired=$($bh.stats.repairedSideCalls))"
    }
} catch {}
if (-not $bridgeUp) {
    Add-Check "v1internal Bridge" "WARN" "Not running on 18797 (started automatically by launch-antigravity.ps1 / setup-routing.ps1 -Enable)"
}

# 6. Model Windows Config (1,048,576 for Gemini 4)
$cfgFile = Join-Path $env:USERPROFILE ".config\billion-context\billion-context.json"
if (Test-Path $cfgFile) {
    try {
        $cfg = Get-Content $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $ctxBridge = $cfg.providers.'http://127.0.0.1:18797'.models.'gemini-4-neon-xhigh'.context
        $ctxUp = $cfg.providers.'https://daily-cloudcode-pa.googleapis.com'.models.'gemini-4-neon-xhigh'.context
        if ($ctxBridge -ge 1000000 -and $ctxUp -ge 1000000) {
            Add-Check "1M Model Windows" "PASS" "gemini-4-neon-xhigh context=$ctxBridge ($cfgFile)"
        } else {
            Add-Check "1M Model Windows" "WARN" "Missing 1M entry in $cfgFile (run node server\antigravity-models.mjs)"
        }
    } catch {
        Add-Check "1M Model Windows" "WARN" "Failed to parse $cfgFile"
    }
} else {
    Add-Check "1M Model Windows" "WARN" "$cfgFile not found"
}

# 7. CLOUD_CODE_URL
$procUrl = $env:CLOUD_CODE_URL
$userUrl = [Environment]::GetEnvironmentVariable("CLOUD_CODE_URL", "User")
$effUrl = if ($procUrl) { $procUrl } else { $userUrl }
if ($effUrl -and $effUrl.Contains("/bili/https://daily-cloudcode-pa.googleapis.com")) {
    Add-Check "Wire Routing" "WARN" "Legacy direct URL ($effUrl) lacks v1internal bridge — preflight side-calls can 400; re-run launch-antigravity.ps1 or setup-routing.ps1 -Enable"
} elseif ($procUrl -and $procUrl.Contains("/bili/")) {
    Add-Check "Wire Routing (Process)" "PASS" $procUrl
} elseif ($userUrl -and $userUrl.Contains("/bili/")) {
    Add-Check "Wire Routing (User Env)" "WARN" "$userUrl (restart Antigravity to inherit in current process)"
} else {
    Add-Check "Wire Routing" "WARN" "Standby (CLOUD_CODE_URL unset; run scripts\launch-antigravity.ps1 or setup-routing.ps1 -Enable)"
}

# 8. Antigravity binaries
$desktopExe = @(
    (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"),
    (Join-Path $env:LOCALAPPDATA "antigravity\Antigravity.exe")
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($desktopExe) {
    Add-Check "Antigravity Desktop" "PASS" $desktopExe
} else {
    Add-Check "Antigravity Desktop" "WARN" "Antigravity.exe not detected in standard LocalAppData path"
}

$agyCmd = Get-Command "agy" -ErrorAction SilentlyContinue
$agyPath = if ($agyCmd) { $agyCmd.Source } elseif (Test-Path (Join-Path $env:LOCALAPPDATA "agy\bin\agy.exe")) { Join-Path $env:LOCALAPPDATA "agy\bin\agy.exe" } else { $null }
if ($agyPath) {
    Add-Check "Antigravity CLI (agy)" "PASS" $agyPath
} else {
    Add-Check "Antigravity CLI (agy)" "INFO" "Not found (optional)"
}

# 9. Active proxy sessions summary
if ($liveOrigin) {
    try {
        $ov = Invoke-RestMethod -Uri "$liveOrigin/__bili/overview" -TimeoutSec 2 -ErrorAction Stop
        $o = $ov.overview
        Add-Check "Proxied Sessions" "INFO" "$($o.sessions) total ($($o.live) live), $($o.requests) reqs, saved $($o.tokensSaved) tok"
    } catch {}
}

# 10. Hook session state
$actPath = Join-Path $DataDir "active-session.json"
if (Test-Path $actPath) {
    try {
        $act = Get-Content $actPath -Raw | ConvertFrom-Json
        Add-Check "Hook Session Bind" "PASS" "conversationId=$($act.current.conversationId) routed=$($act.current.routed)"
    } catch {
        Add-Check "Hook Session Bind" "WARN" "Unreadable $actPath"
    }
} else {
    Add-Check "Hook Session Bind" "INFO" "No hook event recorded yet"
}

$checks | Format-Table -AutoSize
