param(
    [switch]$Install,
    [switch]$Uninstall,
    [switch]$Remove,
    [switch]$RestoreShortcut,
    [switch]$Isolated,
    [switch]$NoRelaunch,
    [switch]$NoWatch,
    [switch]$Silent,
    [string]$ThreadId = $env:CODEX_THREAD_ID
)
$ErrorActionPreference = 'Stop'

function Resolve-FolioPython {
    param([switch]$Windowless)
    $exeName = if ($Windowless) { 'pythonw.exe' } else { 'python.exe' }
    $candidates = New-Object 'System.Collections.Generic.List[string]'
    if ($env:FOLIO_PYTHON -and (Test-Path -LiteralPath $env:FOLIO_PYTHON)) {
        if ($Windowless) {
            $pw = Join-Path (Split-Path -Parent $env:FOLIO_PYTHON) 'pythonw.exe'
            if (Test-Path -LiteralPath $pw) { return $pw }
        }
        return $env:FOLIO_PYTHON
    }
    $cmd = Get-Command $exeName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source -and ($cmd.Source -notmatch 'WindowsApps\\python')) {
        $candidates.Add($cmd.Source)
    }
    $pyCmd = Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pyCmd -and $pyCmd.Source -and ($pyCmd.Source -notmatch 'WindowsApps\\python')) {
        $dir = Split-Path -Parent $pyCmd.Source
        $candidates.Add((Join-Path $dir $exeName))
    }
    foreach ($base in @(
        "$env:LOCALAPPDATA\Programs\Python",
        "$env:ProgramFiles",
        "D:\anaconda3",
        "$env:USERPROFILE\anaconda3",
        "$env:USERPROFILE\miniconda3"
    )) {
        if (-not $base -or -not (Test-Path $base)) { continue }
        $direct = Join-Path $base $exeName
        if (Test-Path -LiteralPath $direct) { $candidates.Add($direct) }
        Get-ChildItem -Path $base -Directory -Filter 'Python3*' -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending | ForEach-Object {
                $p = Join-Path $_.FullName $exeName
                if (Test-Path -LiteralPath $p) { $candidates.Add($p) }
            }
    }
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { return $c }
    }
    if ($Windowless) { return (Resolve-FolioPython) }
    throw "未找到 Python 3 解释器。请先安装 Python 3（https://www.python.org/downloads/）或设置环境变量 FOLIO_PYTHON。"
}

function Resolve-FolioStateDir {
    if ($env:FOLIO_STATE_DIR) { return $env:FOLIO_STATE_DIR }
    if (Test-Path -LiteralPath 'D:\CodexProgress') { return 'D:\CodexProgress' }
    if ($env:LOCALAPPDATA) { return (Join-Path $env:LOCALAPPDATA 'CodexFolio') }
    return (Join-Path $env:USERPROFILE '.codex-folio')
}

$python = Resolve-FolioPython
$pythonw = Resolve-FolioPython -Windowless
$loader = Join-Path $PSScriptRoot 'attach.py'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$stateDir = Resolve-FolioStateDir
$isolatedProfile = Join-Path $stateDir 'folio-isolated-profile'
$logFile = Join-Path $stateDir 'folio-launch.log'
$watcherPidFile = Join-Path $stateDir 'folio-watcher.pid'

function Write-FolioLog {
    param([string]$Message)
    try {
        $dir = Split-Path -Parent $logFile
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 65536)) {
            $tail = Get-Content $logFile -Tail 120 -ErrorAction SilentlyContinue
            Set-Content -Path $logFile -Value $tail -Encoding UTF8
        }
        $line = "{0} [PID={1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $PID, $Message
        Add-Content -Path $logFile -Value $line -Encoding UTF8
    } catch {}
}

function Show-FolioErrorPopup {
    param([string]$Message)
    if ($Silent) { return }
    try {
        $ws = New-Object -ComObject WScript.Shell
        $null = $ws.Popup($Message, 10, 'Codex · Folio Studio', 48)
    } catch {}
}

if (-not ('FolioWin32' -as [type])) {
    Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class FolioWinInfo {
    public IntPtr Hwnd;
    public uint Pid;
    public bool Visible;
    public bool Iconic;
    public string ClassName;
    public string Title;
    public int Width;
    public int Height;
}

public static class FolioWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    public static List<FolioWinInfo> GetWindowsForPids(uint[] pids) {
        var set = new HashSet<uint>(pids);
        var list = new List<FolioWinInfo>();
        EnumWindows((hWnd, lParam) => {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (set.Contains(pid)) {
                var sb = new StringBuilder(256);
                GetWindowText(hWnd, sb, sb.Capacity);
                var cls = new StringBuilder(128);
                GetClassName(hWnd, cls, cls.Capacity);
                RECT r;
                GetWindowRect(hWnd, out r);
                list.Add(new FolioWinInfo {
                    Hwnd = hWnd,
                    Pid = pid,
                    Visible = IsWindowVisible(hWnd),
                    Iconic = IsIconic(hWnd),
                    ClassName = cls.ToString(),
                    Title = sb.ToString(),
                    Width = Math.Max(0, r.Right - r.Left),
                    Height = Math.Max(0, r.Bottom - r.Top)
                });
            }
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static bool FocusWindow(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        if (IsIconic(hWnd)) {
            ShowWindow(hWnd, 9); // SW_RESTORE
        } else if (!IsWindowVisible(hWnd)) {
            ShowWindow(hWnd, 5); // SW_SHOW
        }
        IntPtr fg = GetForegroundWindow();
        uint dummy;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
        uint curThread = GetCurrentThreadId();
        bool attached = false;
        try {
            if (fgThread != 0 && fgThread != curThread) {
                attached = AttachThreadInput(curThread, fgThread, true);
            }
            BringWindowToTop(hWnd);
            return SetForegroundWindow(hWnd);
        } finally {
            if (attached) {
                AttachThreadInput(curThread, fgThread, false);
            }
        }
    }
}
"@
}

if ($Install) {
    Write-FolioLog "install requested (python=$python pythonw=$pythonw stateDir=$stateDir)"
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $daemonCmd = "`"$pythonw`" -B `"$loader`" --daemon"
    Set-ItemProperty -Path $runKey -Name 'CodexFolioDaemon' -Value $daemonCmd -Type String
    Write-Output "[OK] Registered auto-start: HKCU\...\Run\CodexFolioDaemon"

    # Register local Codex plugin marketplace & plugin if Codex MSIX is installed
    try {
        $pkg = Get-AppxPackage OpenAI.Codex -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($pkg) {
            $codexCli = Join-Path $pkg.InstallLocation 'app\resources\codex.exe'
            if (Test-Path -LiteralPath $codexCli) {
                Push-Location $repoRoot
                try {
                    & $codexCli plugin marketplace add $repoRoot 2>$null | Out-Null
                    & $codexCli plugin add folio@folio-local
                } finally {
                    Pop-Location
                }
            }
        }
    } catch {
        Write-Warning "跳过 Codex CLI 插件市场注册：$($_.Exception.Message)"
    }

    # Start or refresh resident universal daemon cleanly
    Start-Process -FilePath $pythonw -ArgumentList @('-B', "`"$loader`"", '--daemon', '--replace') -WindowStyle Hidden
    Start-Sleep -Seconds 1
    Write-Output "[OK] Folio Studio universal daemon started."
    Write-Output "Now open ChatGPT / Codex from Taskbar, Start Menu, or Desktop normally."
    exit 0
}

if ($Uninstall -or $RestoreShortcut) {
    Write-FolioLog "uninstall/restore requested"
    $backup = Join-Path $stateDir 'backup-Agent-Codex.lnk'
    if (Test-Path -LiteralPath $backup) {
        $agentLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Agent\Codex.lnk'
        if (Test-Path -LiteralPath (Split-Path -Parent $agentLnk)) {
            Copy-Item -LiteralPath $backup -Destination $agentLnk -Force
            Write-Output "[OK] Restored original $agentLnk"
        }
    }
    try {
        Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'CodexFolioDaemon' -ErrorAction SilentlyContinue
        Write-Output "[OK] Removed auto-start HKCU\...\Run\CodexFolioDaemon"
    } catch {}
    & $python -B $loader --remove
    Write-Output "[OK] Stopped Folio daemon and removed Folio overlay."
    exit $LASTEXITCODE
}

if ($Remove) {
    Write-FolioLog "remove requested (Isolated=$Isolated)"
    if ($Isolated) {
        & $python -B $loader $isolatedProfile --remove
    } else {
        & $python -B $loader --remove
    }
    exit $LASTEXITCODE
}

function Test-FolioCdpReady {
    param([string]$TargetProfile)
    $candidates = New-Object 'System.Collections.Generic.List[string]'
    if ($TargetProfile) {
        $candidates.Add((Join-Path $TargetProfile 'DevToolsActivePort'))
    } else {
        Get-ChildItem "$env:LOCALAPPDATA\Packages\OpenAI.Codex_*" -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            $candidates.Add((Join-Path $_.FullName 'LocalCache\Roaming\Codex\web\Codex\DevToolsActivePort'))
            $candidates.Add((Join-Path $_.FullName 'LocalCache\Roaming\Codex\web\chatgpt-desktop\DevToolsActivePort'))
        }
        $candidates.Add((Join-Path $env:APPDATA 'Codex\web\Codex\DevToolsActivePort'))
    }
    $existing = @($candidates | Where-Object { Test-Path $_ } | Sort-Object { (Get-Item $_).LastWriteTimeUtc } -Descending)
    foreach ($pf in $existing) {
        try {
            $first = (Get-Content -LiteralPath $pf -TotalCount 1 -ErrorAction SilentlyContinue)
            if (-not $first -or ($first.Trim() -notmatch '^\d+$')) { continue }
            $port = [int]$first.Trim()
            $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$port/json/list")
            $req.Proxy = $null
            $req.Timeout = 800
            $req.ReadWriteTimeout = 800
            $resp = $req.GetResponse()
            try {
                $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
                $json = $sr.ReadToEnd()
                $sr.Close()
            } finally {
                $resp.Close()
            }
            $targets = $json | ConvertFrom-Json
            foreach ($t in @($targets)) {
                if ($t.type -eq 'page' -and $t.url -and ($t.url -split '[?#]')[0] -eq 'app://-/index.html') {
                    return $true
                }
            }
        } catch {}
    }
    return $false
}

function Test-FolioWatcherAlive {
    if (-not (Test-Path $watcherPidFile)) { return $false }
    try {
        $raw = (Get-Content $watcherPidFile -Raw -ErrorAction SilentlyContinue).Trim()
        $pidStr = ($raw -split ':')[0]
        if ($pidStr -notmatch '^\d+$') { return $false }
        $wp = Get-CimInstance Win32_Process -Filter "ProcessId=$pidStr" -ErrorAction SilentlyContinue
        return [bool]($wp -and $wp.CommandLine -match 'attach\.py' -and ($wp.CommandLine -match '--watch|--daemon'))
    } catch {
        return $false
    }
}

function Ensure-FolioWatcher {
    param([string]$TargetProfile)
    if ($NoWatch) { return }
    if (-not $TargetProfile -and (Test-FolioWatcherAlive)) {
        Write-FolioLog "watcher already running"
        return
    }
    $quotedLoader = "`"$loader`""
    $wArgs = @('-B', $quotedLoader, '--daemon')
    if ($TargetProfile) { $wArgs = @('-B', $quotedLoader, "`"$TargetProfile`"", '--watch') }
    $runner = if (Test-Path $pythonw) { $pythonw } else { $python }
    Start-Process -FilePath $runner -ArgumentList $wArgs -WindowStyle Hidden
    Write-FolioLog "watcher/daemon started ($runner)"
}

function Get-MainCodexProcs {
    try {
        $all = @(Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" -ErrorAction SilentlyContinue |
            Where-Object { -not $_.CommandLine -or ($_.CommandLine -notmatch 'folio-isolated-profile') })
        return $all
    } catch {
        return @()
    }
}

function Get-MainCodexBrowsers {
    param($AllMainProcs)
    return @($AllMainProcs | Where-Object { -not $_.CommandLine -or ($_.CommandLine -notmatch '--type=') })
}

function Get-MainCodexDesktopWindows {
    param($AllMainProcs)
    $pids = @($AllMainProcs | ForEach-Object { [uint32]$_.ProcessId })
    if ($pids.Count -eq 0) { return @() }
    return @([FolioWin32]::GetWindowsForPids($pids))
}

function Find-BestCodexAppWindow {
    param($Windows)
    $candidates = @($Windows | Where-Object { $_.ClassName -eq 'Chrome_WidgetWin_1' })
    if ($candidates.Count -eq 0) { return $null }
    $best = $candidates | Sort-Object @{Expression={$_.Visible};Descending=$true}, @{Expression={$_.Width * $_.Height};Descending=$true} | Select-Object -First 1
    return $best
}

function Stop-MainCodexCompletely {
    param([switch]$GracefulFirst)
    $procs = Get-MainCodexProcs
    if ($procs.Count -eq 0) { return }
    if ($GracefulFirst) {
        $browsers = Get-MainCodexBrowsers $procs
        foreach ($b in $browsers) {
            try {
                $gp = Get-Process -Id $b.ProcessId -ErrorAction SilentlyContinue
                if ($gp) { $null = $gp.CloseMainWindow() }
            } catch {}
        }
        $deadline = (Get-Date).AddSeconds(4)
        while ((Get-Date) -lt $deadline) {
            if ((Get-MainCodexProcs).Count -eq 0) { break }
            Start-Sleep -Milliseconds 200
        }
    }
    foreach ($p in (Get-MainCodexProcs)) {
        try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
    }
    $killDeadline = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $killDeadline) {
        if ((Get-MainCodexProcs).Count -eq 0) { break }
        Start-Sleep -Milliseconds 150
    }
    Start-Sleep -Milliseconds 300
}

function Clear-StaleDevToolsPort {
    param([string]$MsixRealProfile)
    $candidates = @(
        (Join-Path $env:APPDATA 'Codex\web\Codex\DevToolsActivePort')
    )
    if ($MsixRealProfile) {
        $candidates += (Join-Path $MsixRealProfile 'DevToolsActivePort')
    }
    foreach ($f in $candidates) {
        if (Test-Path $f) {
            try { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } catch {}
        }
    }
}

function Test-DragonBootSplashActive {
    try {
        $dPids = @(Get-Process -Name 'DragonCodexBoot' -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
        if ($dPids.Count -eq 0) { return $false }
        $wins = [FolioWin32]::GetWindowsForPids($dPids)
        return [bool]($wins | Where-Object { $_.Visible -and $_.Width -ge 300 -and $_.Height -ge 200 } | Select-Object -First 1)
    } catch {
        return $false
    }
}

if ($Isolated) {
    Write-FolioLog "isolated launch requested"
    $package = Get-AppxPackage OpenAI.Codex | Select-Object -First 1
    $exe = Join-Path $package.InstallLocation 'app\ChatGPT.exe'
    $arguments = @("--user-data-dir=$isolatedProfile", '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1')
    if ($ThreadId) {
        $id = [guid]::Parse($ThreadId)
        $arguments += "codex://threads/$id"
    }
    if (-not (Test-FolioCdpReady -TargetProfile $isolatedProfile)) {
        $staleIso = Join-Path $isolatedProfile 'DevToolsActivePort'
        if (Test-Path $staleIso) { Remove-Item -LiteralPath $staleIso -Force -ErrorAction SilentlyContinue }
        Start-Process -FilePath $exe -ArgumentList $arguments -WindowStyle Normal
    }
    & $python -B $loader $isolatedProfile
    $rc = $LASTEXITCODE
    if ($rc -eq 0) { Ensure-FolioWatcher -TargetProfile $isolatedProfile }
    exit $rc
}

# Acquire single-instance launch mutex so rapid double-clicks never kill a cold-starting Codex
$mutex = New-Object System.Threading.Mutex($false, 'Local\CodexFolioLauncher')
$hasLock = $false
try {
    try {
        $hasLock = $mutex.WaitOne(500)
    } catch [System.Threading.AbandonedMutexException] {
        $hasLock = $true
    }
    if (-not $hasLock) {
        Write-FolioLog "another Folio launch is already in progress; focusing existing window if ready"
        $existingWin = Find-BestCodexAppWindow (Get-MainCodexDesktopWindows (Get-MainCodexProcs))
        if ($existingWin) { $null = [FolioWin32]::FocusWindow($existingWin.Hwnd) }
        exit 0
    }

    # Resolve MSIX native launch target & real profile
    $alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\chatgpt-desktop.exe'
    $pkg = Get-AppxPackage OpenAI.Codex | Select-Object -First 1
    $msixRealProfile = Get-ChildItem "$env:LOCALAPPDATA\Packages\OpenAI.Codex_*" -Directory -ErrorAction SilentlyContinue |
        Select-Object -First 1 |
        ForEach-Object { Join-Path $_.FullName 'LocalCache\Roaming\Codex\web\Codex' }

    if (Test-Path $alias) {
        $launchExe = $alias
        $mainUserData = Join-Path $env:APPDATA 'Codex\web\Codex'
    } else {
        $launchExe = Join-Path $pkg.InstallLocation 'app\ChatGPT.exe'
        $mainUserData = if ($msixRealProfile -and (Test-Path $msixRealProfile)) { $msixRealProfile } else { Join-Path $env:APPDATA 'Codex\web\Codex' }
    }

    $mainArgs = @("--user-data-dir=$mainUserData", '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1')
    if ($ThreadId) {
        $id = [guid]::Parse($ThreadId)
        $mainArgs += "codex://threads/$id"
    }

    $allMain = @(Get-MainCodexProcs)
    $browsers = @(Get-MainCodexBrowsers $allMain)
    $desktopWins = @(Get-MainCodexDesktopWindows $allMain)
    $appWin = Find-BestCodexAppWindow $desktopWins
    $cdpReady = Test-FolioCdpReady

    $primaryBrowser = $browsers | Select-Object -First 1
    $browserAgeSec = 0
    $hasCdpFlag = $false
    if ($primaryBrowser) {
        try {
            $browserAgeSec = ((Get-Date) - $primaryBrowser.CreationDate).TotalSeconds
        } catch { $browserAgeSec = 999 }
        $hasCdpFlag = [bool]($primaryBrowser.CommandLine -match '--remote-debugging-port=')
    }

    Write-FolioLog ("state: mainProcs={0} browsers={1} desktopWins={2} appWin={3} cdpReady={4} hasCdpFlag={5} ageSec={6:N1}" -f `
        $allMain.Count, $browsers.Count, $desktopWins.Count, ([bool]$appWin), $cdpReady, $hasCdpFlag, $browserAgeSec)

    # Case 1: Ghost / wrong-desktop / windowless zombie Codex (alive >= 10s with ZERO windows on caller desktop)
    if ($allMain.Count -gt 0 -and $desktopWins.Count -eq 0 -and $browserAgeSec -ge 10) {
        Write-FolioLog "ghost-process-detected (zero windows on current desktop); cleaning up and relaunching"
        Stop-MainCodexCompletely
        Clear-StaleDevToolsPort -MsixRealProfile $msixRealProfile
        $allMain = @()
        $cdpReady = $false
    }

    # Case 2: Already running cleanly on this desktop with CDP ready -> focus immediately + ensure Folio
    if ($allMain.Count -gt 0 -and $cdpReady) {
        Write-FolioLog "warm-attach to running CDP Codex"
        if ($appWin) {
            $null = [FolioWin32]::FocusWindow($appWin.Hwnd)
        } else {
            # Running on same desktop (e.g. tray) without main app window visible: signal singleton to show window
            Start-Process -FilePath $launchExe -ArgumentList $mainArgs -WindowStyle Normal
        }
        $rc = 0
        if (-not (Test-FolioWatcherAlive)) {
            & $python -B $loader --if-needed
            $rc = $LASTEXITCODE
            if ($rc -eq 0) { Ensure-FolioWatcher }
        } else {
            Write-FolioLog "watcher already running; skipped redundant attach"
        }
        Write-FolioLog "warm-attach finished rc=$rc"
        exit $rc
    }

    # Case 3: Codex is already mid-startup WITH CDP flag -> do NOT kill it, just wait and attach!
    if ($allMain.Count -gt 0 -and $hasCdpFlag) {
        Write-FolioLog "cdp-codex warming up; waiting for attach without relaunch"
        & $python -B $loader
        $rc = $LASTEXITCODE
        if ($rc -eq 0) {
            Ensure-FolioWatcher
            $refWin = Find-BestCodexAppWindow (Get-MainCodexDesktopWindows (Get-MainCodexProcs))
            if ($refWin -and (-not (Test-DragonBootSplashActive))) {
                $null = [FolioWin32]::FocusWindow($refWin.Hwnd)
            }
        }
        Write-FolioLog "warmup-attach finished rc=$rc"
        exit $rc
    }

    # Case 4: Running plain Codex WITHOUT CDP -> gracefully restart with CDP
    if ($allMain.Count -gt 0) {
        if ($NoRelaunch) {
            Write-FolioLog "error: Codex running without CDP and -NoRelaunch set"
            Write-Error 'Codex 主窗口正在运行但未开启调试端口；请先退出 Codex 或去掉 -NoRelaunch 自动重启。'
            exit 1
        }
        Write-FolioLog "restarting non-CDP Codex cleanly to enable Folio"
        Stop-MainCodexCompletely -GracefulFirst
    }

    # Case 5: Cold start fresh Main Codex on user's desktop with explicit Normal window style
    Clear-StaleDevToolsPort -MsixRealProfile $msixRealProfile
    Write-FolioLog "launching fresh Codex: $launchExe $($mainArgs -join ' ')"
    Start-Process -FilePath $launchExe -ArgumentList $mainArgs -WindowStyle Normal
    & $python -B $loader
    $rc = $LASTEXITCODE
    if ($rc -eq 0) {
        Ensure-FolioWatcher
        $refWin = Find-BestCodexAppWindow (Get-MainCodexDesktopWindows (Get-MainCodexProcs))
        if ($refWin -and (-not $refWin.Visible -or $refWin.Iconic) -and (-not (Test-DragonBootSplashActive))) {
            $null = [FolioWin32]::FocusWindow($refWin.Hwnd)
        }
        Write-FolioLog "cold-launch attach ok (windowVisible=$($refWin -and $refWin.Visible))"
    } else {
        Write-FolioLog "cold-launch attach FAILED rc=$rc"
        Show-FolioErrorPopup "Codex · Folio Studio 挂载超时或失败（退出码 $rc）。`n请查看日志：$logFile"
    }
    exit $rc
} catch {
    $errMsg = $_.Exception.Message
    Write-FolioLog "FATAL: $errMsg"
    Show-FolioErrorPopup "Codex · Folio Studio 启动异常：`n$errMsg`n`n日志：$logFile"
    exit 1
} finally {
    if ($hasLock) {
        try { $mutex.ReleaseMutex() } catch {}
    }
    $mutex.Dispose()
}
