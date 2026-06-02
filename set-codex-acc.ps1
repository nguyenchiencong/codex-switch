#!/usr/bin/env pwsh

[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet("save", "use", "login", "rm", "list", "current", "usage")]
    [string]$Command = "use",

    [Parameter(Position=1)]
    [string]$Name,

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$codexDir = Join-Path $HOME ".codex"
$accountsDir = Join-Path $codexDir "accounts"
$authPath = Join-Path $codexDir "auth.json"
$currentNamePath = Join-Path $codexDir "current"
$accountNamePattern = "^[a-zA-Z0-9][a-zA-Z0-9._-]*$"
$ExtraArgs = @($ExtraArgs | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

function Normalize-AccountName {
    param([string]$RawName)

    if ([string]::IsNullOrWhiteSpace($RawName)) {
        throw "Account name is required."
    }

    $trimmed = $RawName.Trim()
    if ($trimmed.ToLower().EndsWith(".json")) {
        $trimmed = $trimmed.Substring(0, $trimmed.Length - 5)
    }

    if ($trimmed -notmatch $accountNamePattern) {
        throw "Invalid account name. Allowed: letters, numbers, dot, underscore, hyphen."
    }

    return $trimmed
}

function Get-AccountFilePath {
    param([string]$AccountName)
    Join-Path $accountsDir "$AccountName.json"
}

function Get-AuthAccountId {
    param([string]$Path)

    if (-not (Test-Path $Path)) {
        return $null
    }

    try {
        $auth = Get-Content -Path $Path -Raw | ConvertFrom-Json
        return $auth.tokens.account_id
    } catch {
        return $null
    }
}

function Ensure-Dir {
    param([string]$Path)
    if (-not (Test-Path $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
}

function Get-AccountNames {
    if (-not (Test-Path $accountsDir)) {
        return @()
    }

    return @(Get-ChildItem -Path $accountsDir -Filter "*.json" -File |
        ForEach-Object { [System.IO.Path]::GetFileNameWithoutExtension($_.Name) } |
        Sort-Object)
}

function Get-CurrentAccountName {
    $liveAccountId = Get-AuthAccountId $authPath

    if ((Test-Path $currentNamePath) -and $liveAccountId) {
        $current = (Get-Content $currentNamePath -Raw).Trim()
        if (-not [string]::IsNullOrWhiteSpace($current)) {
            $currentPath = Get-AccountFilePath $current
            if ((Get-AuthAccountId $currentPath) -eq $liveAccountId) {
                return $current
            }
        }
    }

    if ($liveAccountId) {
        foreach ($account in Get-AccountNames) {
            $accountPath = Get-AccountFilePath $account
            if ((Get-AuthAccountId $accountPath) -eq $liveAccountId) {
                return $account
            }
        }
    }

    if (-not (Test-Path $authPath)) {
        return $null
    }

    $item = Get-Item $authPath -Force
    if (-not $item.LinkType) {
        return $null
    }

    $targetPath = if ([System.IO.Path]::IsPathRooted($item.Target)) {
        $item.Target
    } else {
        Join-Path (Split-Path -Parent $authPath) $item.Target
    }

    try {
        $resolvedTarget = [System.IO.Path]::GetFullPath($targetPath)
        $resolvedAccountsRoot = [System.IO.Path]::GetFullPath($accountsDir)
        if ($resolvedTarget.StartsWith($resolvedAccountsRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
            return [System.IO.Path]::GetFileNameWithoutExtension($resolvedTarget)
        }
    } catch {
        return $null
    }

    return $null
}

function Set-CurrentAccountName {
    param([string]$AccountName)
    Ensure-Dir $codexDir
    Set-Content -Path $currentNamePath -Value "$AccountName`n" -Encoding utf8
}

function Clear-CurrentAccountName {
    if (Test-Path $currentNamePath) {
        Remove-Item -Path $currentNamePath -Force
    }
}

function Sync-CurrentAccountSnapshot {
    $current = Get-CurrentAccountName
    if (-not $current) {
        return
    }

    if (-not (Test-Path $authPath)) {
        return
    }

    $destination = Get-AccountFilePath $current
    Ensure-Dir $accountsDir
    Copy-Item -Path $authPath -Destination $destination -Force
}

function Save-Account {
    param(
        [string]$RawName,
        [switch]$SetCurrent = $true
    )

    $accountName = Normalize-AccountName $RawName
    if (-not (Test-Path $authPath)) {
        throw "Missing Codex auth file: $authPath"
    }

    Ensure-Dir $accountsDir
    $destination = Get-AccountFilePath $accountName
    Copy-Item -Path $authPath -Destination $destination -Force
    if ($SetCurrent) {
        Set-CurrentAccountName $accountName
    }

    Write-Host "Saved current Codex auth as '$accountName'." -ForegroundColor Green
}

function Login-Account {
    param(
        [string]$RawName,
        [string[]]$LoginArgs = @()
    )

    $accountName = Normalize-AccountName $RawName
    Ensure-Dir $accountsDir

    $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("codex-switch-login-" + [System.Guid]::NewGuid().ToString("N"))
    $tempCodexDir = Join-Path $tempRoot ".codex"
    $mainAuthBackupPath = Join-Path $tempRoot "main-auth-backup.json"

    $oldHome = $env:HOME
    $oldUserProfile = $env:USERPROFILE
    $oldAppData = $env:APPDATA
    $oldLocalAppData = $env:LOCALAPPDATA
    $oldXdgConfigHome = $env:XDG_CONFIG_HOME
    $oldHomeDrive = $env:HOMEDRIVE
    $oldHomePath = $env:HOMEPATH
    $oldCodexHome = if (Test-Path Env:\CODEX_HOME) { $env:CODEX_HOME } else { $null }
    $originalMainAuthExists = Test-Path $authPath

    try {
        Ensure-Dir $tempCodexDir
        if ($originalMainAuthExists) {
            Copy-Item -Path $authPath -Destination $mainAuthBackupPath -Force
        }

        Write-Host "Launching Codex login in isolated temp home for '$accountName'..." -ForegroundColor Cyan

        $env:HOME = $tempRoot
        $env:USERPROFILE = $tempRoot
        $env:APPDATA = Join-Path $tempRoot "AppData\Roaming"
        $env:LOCALAPPDATA = Join-Path $tempRoot "AppData\Local"
        $env:XDG_CONFIG_HOME = Join-Path $tempRoot ".config"
        $env:HOMEDRIVE = [System.IO.Path]::GetPathRoot($tempRoot).TrimEnd('\')
        $env:HOMEPATH = $tempRoot.Substring([System.IO.Path]::GetPathRoot($tempRoot).Length - 1)
        $env:CODEX_HOME = $tempCodexDir

        Ensure-Dir $env:APPDATA
        Ensure-Dir $env:LOCALAPPDATA
        Ensure-Dir $env:XDG_CONFIG_HOME

        $LoginArgs = @($LoginArgs | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
        if ($LoginArgs.Count -gt 0) {
            & codex login @LoginArgs
        } else {
            & codex login
        }
        if ($LASTEXITCODE -ne 0) {
            throw "codex login failed with exit code $LASTEXITCODE"
        }

        $candidateAuthPaths = @(
            Join-Path $tempRoot ".codex\auth.json"
            Join-Path $env:APPDATA ".codex\auth.json"
            Join-Path $env:LOCALAPPDATA ".codex\auth.json"
            Join-Path $env:XDG_CONFIG_HOME ".codex\auth.json"
        ) | Where-Object { Test-Path $_ }

        $discoveredAuthPaths = @(Get-ChildItem -Path $tempRoot -Filter "auth.json" -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '[\\/]\\.codex[\\/]' } |
            Select-Object -ExpandProperty FullName -Unique)

        $authCandidates = @($candidateAuthPaths + $discoveredAuthPaths | Select-Object -Unique)
        if ($authCandidates.Count -eq 0 -and (Test-Path $authPath)) {
            $mainAuthChanged = $true
            if ($originalMainAuthExists -and (Test-Path $mainAuthBackupPath)) {
                $mainAuthChanged = (Get-FileHash $authPath -Algorithm SHA256).Hash -ne (Get-FileHash $mainAuthBackupPath -Algorithm SHA256).Hash
            }

            if ($mainAuthChanged) {
                $authCandidates = @($authPath)
            }
        }

        if ($authCandidates.Count -eq 0) {
            throw "Login completed but no auth file was found anywhere under $tempRoot, and the main auth file did not change"
        }

        Copy-Item -Path $authCandidates[0] -Destination (Get-AccountFilePath $accountName) -Force
        Write-Host "Imported login as '$accountName' without changing the active main-home account." -ForegroundColor Green
    } finally {
        if (Test-Path $mainAuthBackupPath) {
            Copy-Item -Path $mainAuthBackupPath -Destination $authPath -Force
        } elseif ((Test-Path $authPath) -and (-not $originalMainAuthExists)) {
            Remove-Item -Path $authPath -Force
        }

        $env:HOME = $oldHome
        $env:USERPROFILE = $oldUserProfile
        $env:APPDATA = $oldAppData
        $env:LOCALAPPDATA = $oldLocalAppData
        $env:XDG_CONFIG_HOME = $oldXdgConfigHome
        $env:HOMEDRIVE = $oldHomeDrive
        $env:HOMEPATH = $oldHomePath

        if ($null -ne $oldCodexHome) {
            $env:CODEX_HOME = $oldCodexHome
        } else {
            if (Test-Path Env:\CODEX_HOME) {
                Remove-Item Env:\CODEX_HOME -Force
            }
        }

        if (Test-Path $tempRoot) {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Use-Account {
    param([string]$RawName)

    $accountName = Normalize-AccountName $RawName
    $source = Get-AccountFilePath $accountName
    if (-not (Test-Path $source)) {
        throw "Account '$accountName' not found at $source"
    }

    Ensure-Dir $codexDir
    Ensure-Dir $accountsDir
    Sync-CurrentAccountSnapshot

    if ($IsWindows) {
        Copy-Item -Path $source -Destination $authPath -Force
    } else {
        if (Test-Path $authPath) {
            Remove-Item $authPath -Force
        }
        New-Item -ItemType SymbolicLink -Path $authPath -Target ([System.IO.Path]::GetFullPath($source)) -Force | Out-Null
    }

    Set-CurrentAccountName $accountName
    Write-Host "Switched Codex auth to '$accountName'." -ForegroundColor Green
}

function Remove-Account {
    param([string]$RawName)

    $accountName = Normalize-AccountName $RawName
    $source = Get-AccountFilePath $accountName
    if (-not (Test-Path $source)) {
        throw "Account '$accountName' not found at $source"
    }

    $current = Get-CurrentAccountName
    if ($current -eq $accountName) {
        throw "Cannot remove active account '$accountName'. Switch to another account first."
    }

    Remove-Item -Path $source -Force

    if (Test-Path $currentNamePath) {
        $marker = (Get-Content $currentNamePath -Raw).Trim()
        if ($marker -eq $accountName) {
            Clear-CurrentAccountName
        }
    }

    Write-Host "Removed saved Codex account '$accountName'." -ForegroundColor Green
}

function Select-AccountInteractive {
    $accounts = @(Get-AccountNames)
    if ($accounts.Count -eq 0) {
        throw "No saved accounts. Run: ./set-codex-acc.ps1 save <name>"
    }

    $current = Get-CurrentAccountName
    Write-Host "Select account:" -ForegroundColor Cyan

    for ($i = 0; $i -lt $accounts.Count; $i++) {
        $name = $accounts[$i]
        $marker = if ($name -eq $current) { "*" } else { " " }
        Write-Host ("[{0}] {1} {2}" -f ($i + 1), $marker, $name)
    }

    if ([Console]::IsInputRedirected) {
        throw "Interactive selection requires a TTY. Use: ./set-codex-acc.ps1 use <name>"
    }

    $choice = (Read-Host "Enter number or account name").Trim()
    if ([string]::IsNullOrWhiteSpace($choice)) {
        throw "No selection provided."
    }

    $selectedIndex = 0
    if ([int]::TryParse($choice, [ref]$selectedIndex)) {
        if ($selectedIndex -lt 1 -or $selectedIndex -gt $accounts.Count) {
            throw "Selection out of range."
        }
        return $accounts[$selectedIndex - 1]
    }

    if ($accounts -contains $choice) {
        return $choice
    }

    throw "Invalid selection. Enter a number from the list or an exact account name."
}

function Get-CodexCommandPath {
    $command = Get-Command codex -ErrorAction SilentlyContinue
    if (-not $command) {
        throw "The 'codex' command was not found in PATH."
    }

    return $command.Source
}

function Get-FreeTcpPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        return ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port
    } finally {
        $listener.Stop()
    }
}

function Connect-WebSocketWithRetry {
    param(
        [string]$Uri,
        [int]$TimeoutMs = 10000
    )

    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    $lastError = $null

    while ([DateTime]::UtcNow -lt $deadline) {
        $socket = [System.Net.WebSockets.ClientWebSocket]::new()
        $cts = [System.Threading.CancellationTokenSource]::new(1500)

        try {
            $socket.ConnectAsync([Uri]$Uri, $cts.Token).GetAwaiter().GetResult() | Out-Null
            return $socket
        } catch {
            $lastError = $_
            $socket.Dispose()
            Start-Sleep -Milliseconds 200
        } finally {
            $cts.Dispose()
        }
    }

    throw "Failed to connect to Codex app-server at $Uri. $($lastError.Exception.Message)"
}

function Send-WebSocketJson {
    param(
        [System.Net.WebSockets.ClientWebSocket]$Socket,
        [string]$Json
    )

    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Json)
    $segment = [ArraySegment[byte]]::new($bytes)
    $Socket.SendAsync(
        $segment,
        [System.Net.WebSockets.WebSocketMessageType]::Text,
        $true,
        [System.Threading.CancellationToken]::None
    ).GetAwaiter().GetResult() | Out-Null
}

function Receive-WebSocketJson {
    param(
        [System.Net.WebSockets.ClientWebSocket]$Socket,
        [int]$TimeoutMs = 5000
    )

    $buffer = New-Object byte[] 65536
    $segment = [ArraySegment[byte]]::new($buffer)
    $cts = [System.Threading.CancellationTokenSource]::new($TimeoutMs)

    try {
        $result = $Socket.ReceiveAsync($segment, $cts.Token).GetAwaiter().GetResult()
        if ($result.Count -eq 0) {
            throw "Codex app-server closed the WebSocket before replying."
        }

        return [System.Text.Encoding]::UTF8.GetString($buffer, 0, $result.Count)
    } finally {
        $cts.Dispose()
    }
}

function Receive-WebSocketResponse {
    param(
        [System.Net.WebSockets.ClientWebSocket]$Socket,
        [int]$ExpectedId,
        [int]$TimeoutMs = 10000
    )

    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    $lastPayload = $null

    while ([DateTime]::UtcNow -lt $deadline) {
        $remainingMs = [int][Math]::Max(1, ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
        $payloadText = Receive-WebSocketJson -Socket $Socket -TimeoutMs $remainingMs

        try {
            $payload = $payloadText | ConvertFrom-Json
        } catch {
            $lastPayload = $payloadText
            continue
        }

        $lastPayload = $payload
        if ($payload.PSObject.Properties.Name -notcontains "id") {
            continue
        }

        if ($payload.id -eq $ExpectedId) {
            return $payload
        }
    }

    $details = if ($lastPayload -is [string]) { $lastPayload } elseif ($lastPayload) { $lastPayload | ConvertTo-Json -Depth 10 -Compress } else { "no payload received" }
    throw "Timed out waiting for Codex app-server response id $ExpectedId. Last payload: $details"
}

function Invoke-CodexRateLimitsRead {
    param([string]$AccountPath)

    if (-not (Test-Path $AccountPath)) {
        throw "Account file not found: $AccountPath"
    }

    $codexCommand = Get-CodexCommandPath
    $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("codex-switch-usage-" + [System.Guid]::NewGuid().ToString("N"))
    $tempCodexDir = Join-Path $tempRoot ".codex"
    $socket = $null
    $job = $null

    try {
        Ensure-Dir $tempCodexDir
        Copy-Item -Path $AccountPath -Destination (Join-Path $tempCodexDir "auth.json") -Force

        $port = Get-FreeTcpPort
        $listenUri = "ws://127.0.0.1:$port"

        $job = Start-Job -ScriptBlock {
            param($CodexCommand, $TempRoot, $TempCodexDir, $Port)

            $ErrorActionPreference = "Stop"
            $env:CODEX_HOME = $TempCodexDir
            $env:HOME = $TempRoot
            $env:USERPROFILE = $TempRoot
            $env:APPDATA = Join-Path $TempRoot "AppData\Roaming"
            $env:LOCALAPPDATA = Join-Path $TempRoot "AppData\Local"
            $env:XDG_CONFIG_HOME = Join-Path $TempRoot ".config"
            $env:HOMEDRIVE = [System.IO.Path]::GetPathRoot($TempRoot).TrimEnd('\')
            $env:HOMEPATH = $TempRoot.Substring([System.IO.Path]::GetPathRoot($TempRoot).Length - 1)

            New-Item -ItemType Directory -Force -Path $env:APPDATA, $env:LOCALAPPDATA, $env:XDG_CONFIG_HOME | Out-Null

            & $CodexCommand app-server --listen ("ws://127.0.0.1:{0}" -f $Port)
        } -ArgumentList $codexCommand, $tempRoot, $tempCodexDir, $port

        $socket = Connect-WebSocketWithRetry -Uri $listenUri

        Send-WebSocketJson -Socket $socket -Json '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"codex-switch","title":null,"version":"1.0.0"},"capabilities":{"experimentalApi":true,"optOutNotificationMethods":[]}}}'
        $initPayload = Receive-WebSocketResponse -Socket $socket -ExpectedId 1
        if ($initPayload.PSObject.Properties.Name -contains "error") {
            throw "Codex initialize failed: $($initPayload.error.message)"
        }
        if ($initPayload.PSObject.Properties.Name -notcontains "result") {
            throw "Codex initialize returned no result payload."
        }

        Send-WebSocketJson -Socket $socket -Json '{"jsonrpc":"2.0","id":2,"method":"account/rateLimits/read","params":null}'
        $ratePayload = Receive-WebSocketResponse -Socket $socket -ExpectedId 2
        if ($ratePayload.PSObject.Properties.Name -contains "error") {
            throw "Codex rate limit lookup failed: $($ratePayload.error.message)"
        }
        if ($ratePayload.PSObject.Properties.Name -notcontains "result") {
            throw "Codex rate limit lookup returned no result payload."
        }

        return $ratePayload.result
    } finally {
        if ($socket) {
            $socket.Dispose()
        }

        if ($job) {
            Stop-Job -Job $job -ErrorAction SilentlyContinue | Out-Null
            Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
        }

        if (Test-Path $tempRoot) {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Get-RateLimitSnapshots {
    param($RateLimitResult)

    $snapshots = @()

    if ($RateLimitResult.rateLimits) {
        $snapshots += $RateLimitResult.rateLimits
    }

    if ($RateLimitResult.rateLimitsByLimitId) {
        $snapshots += @($RateLimitResult.rateLimitsByLimitId.PSObject.Properties |
            ForEach-Object { $_.Value } |
            Where-Object { $_ })
    }

    return @($snapshots | Where-Object { $_ } | Select-Object -Unique)
}

function Get-RateLimitWindow {
    param(
        $RateLimitResult,
        [int]$PreferredWindowMinutes
    )

    $candidates = @()
    foreach ($snapshot in Get-RateLimitSnapshots $RateLimitResult) {
        foreach ($window in @($snapshot.primary, $snapshot.secondary)) {
            if (-not $window) {
                continue
            }

            $candidates += [pscustomobject]@{
                Snapshot = $snapshot
                Window = $window
            }
        }
    }

    if ($candidates.Count -eq 0) {
        return $null
    }

    $preferred = $candidates |
        Where-Object { $_.Window.windowDurationMins -eq $PreferredWindowMinutes } |
        Select-Object -First 1
    if ($preferred) {
        return $preferred
    }

    return $candidates |
        Sort-Object { $_.Window.windowDurationMins } -Descending |
        Select-Object -First 1
}

function Format-UsageWindow {
    param(
        [string]$Label,
        $Window
    )

    $usedPercent = [double]$Window.usedPercent
    $remainingPercent = [math]::Max(0, 100 - $usedPercent)
    $resetText = Format-ResetTime $Window.resetsAt

    return "$Label remaining: $(Format-Percent $remainingPercent)%  reset: $resetText"
}

function Format-Percent {
    param([double]$Value)

    if ([math]::Abs($Value - [math]::Round($Value)) -lt 0.05) {
        return ("{0:0}" -f $Value)
    }

    return ("{0:0.0}" -f $Value)
}

function Format-ResetTime {
    param($UnixSeconds)

    if ($null -eq $UnixSeconds) {
        return "unknown"
    }

    return [DateTimeOffset]::FromUnixTimeSeconds([int64]$UnixSeconds).ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss zzz")
}

function Get-UsageReportLine {
    param(
        [string]$AccountName,
        [string]$CurrentAccountName
    )

    $accountPath = Get-AccountFilePath $AccountName
    $rateLimitResult = Invoke-CodexRateLimitsRead $accountPath
    $weeklyWindow = Get-RateLimitWindow -RateLimitResult $rateLimitResult -PreferredWindowMinutes 10080
    $fiveHourWindow = Get-RateLimitWindow -RateLimitResult $rateLimitResult -PreferredWindowMinutes 300

    if (-not $weeklyWindow) {
        throw "No usage window was returned by Codex."
    }

    $planType = if ($weeklyWindow.Snapshot.planType) { $weeklyWindow.Snapshot.planType } else { "unknown" }
    $marker = if ($AccountName -eq $CurrentAccountName) { "*" } else { " " }
    $usageSegments = @(
        (Format-UsageWindow -Label "weekly" -Window $weeklyWindow.Window)
    )

    if ($fiveHourWindow -and $fiveHourWindow.Window.windowDurationMins -eq 300) {
        $usageSegments += (Format-UsageWindow -Label "5h" -Window $fiveHourWindow.Window)
    }

    return "$marker $AccountName  $($usageSegments -join '  ')  plan: $planType"
}

function Show-Usage {
    param([string]$RawName)

    $current = Get-CurrentAccountName
    $accounts = @(if ($RawName) {
        @((Normalize-AccountName $RawName))
    } else {
        @(Get-AccountNames)
    })

    if ($accounts.Count -eq 0) {
        Write-Host "No saved Codex accounts. Run: ./set-codex-acc.ps1 save <name>" -ForegroundColor Yellow
        return
    }

    foreach ($account in $accounts) {
        $accountPath = Get-AccountFilePath $account
        if (-not (Test-Path $accountPath)) {
            throw "Account '$account' not found at $accountPath"
        }
    }

    foreach ($account in $accounts) {
        try {
            Write-Host (Get-UsageReportLine -AccountName $account -CurrentAccountName $current)
        } catch {
            $marker = if ($account -eq $current) { "*" } else { " " }
            Write-Host "$marker $account  usage lookup failed: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
}

function Show-Accounts {
    $accounts = @(Get-AccountNames)
    if ($accounts.Count -eq 0) {
        Write-Host "No saved Codex accounts. Run: ./set-codex-acc.ps1 save <name>" -ForegroundColor Yellow
        return
    }

    $current = Get-CurrentAccountName
    foreach ($account in $accounts) {
        $marker = if ($account -eq $current) { "*" } else { " " }
        Write-Host "$marker $account"
    }
}

function Show-Current {
    $current = Get-CurrentAccountName
    if ($current) {
        Write-Host $current
    } else {
        Write-Host "No Codex account is active yet." -ForegroundColor Yellow
    }
}

try {
    switch ($Command) {
        "save" {
            if (-not $Name) { throw "Usage: ./set-codex-acc.ps1 save <name>" }
            Save-Account $Name
        }
        "use" {
            if (-not $Name) {
                $Name = Select-AccountInteractive
            }
            Use-Account $Name
        }
        "login" {
            if (-not $Name) { throw "Usage: ./set-codex-acc.ps1 login <name> [codex login args...]" }
            Login-Account -RawName $Name -LoginArgs $ExtraArgs
        }
        "rm" {
            if (-not $Name) { throw "Usage: ./set-codex-acc.ps1 rm <name>" }
            Remove-Account $Name
        }
        "list" {
            Show-Accounts
        }
        "current" {
            Show-Current
        }
        "usage" {
            Show-Usage $Name
        }
        default {
            throw "Unknown command '$Command'"
        }
    }
} catch {
    Write-Error $_
    exit 1
}
