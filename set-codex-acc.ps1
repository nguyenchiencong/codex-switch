#!/usr/bin/env pwsh

[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [ValidateSet("save", "use", "list", "current")]
    [string]$Command = "use",

    [Parameter(Position=1)]
    [string]$Name
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$codexDir = Join-Path $HOME ".codex"
$accountsDir = Join-Path $codexDir "accounts"
$authPath = Join-Path $codexDir "auth.json"
$currentNamePath = Join-Path $codexDir "current"
$accountNamePattern = "^[a-zA-Z0-9][a-zA-Z0-9._-]*$"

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
    if (Test-Path $currentNamePath) {
        $current = (Get-Content $currentNamePath -Raw).Trim()
        if (-not [string]::IsNullOrWhiteSpace($current)) {
            return $current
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

function Save-Account {
    param([string]$RawName)

    $accountName = Normalize-AccountName $RawName
    if (-not (Test-Path $authPath)) {
        throw "Missing Codex auth file: $authPath"
    }

    Ensure-Dir $accountsDir
    $destination = Get-AccountFilePath $accountName
    Copy-Item -Path $authPath -Destination $destination -Force

    Write-Host "Saved current Codex auth as '$accountName'." -ForegroundColor Green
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
        "list" {
            Show-Accounts
        }
        "current" {
            Show-Current
        }
        default {
            throw "Unknown command '$Command'"
        }
    }
} catch {
    Write-Error $_
    exit 1
}
