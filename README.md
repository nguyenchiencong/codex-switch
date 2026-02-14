# Codex Account Switcher (PowerShell)

A PowerShell account switcher for Codex that mirrors the workflow from `Sls0n/codex-account-switcher`:

- Save the current `~/.codex/auth.json` as a named snapshot
- Switch to a saved account quickly
- List saved accounts and mark the active one
- Show the current active account

## Requirements

- PowerShell (`pwsh`)
- Codex auth file at `~/.codex/auth.json`

## Usage

```powershell
# Save current login as a named account
./set-codex-acc.ps1 save work

# Switch to account by name
./set-codex-acc.ps1 use work

# Interactive picker (if no name is provided)
./set-codex-acc.ps1 use

# List all saved accounts (* = active)
./set-codex-acc.ps1 list

# Show the active account name
./set-codex-acc.ps1 current
```

## Storage

- Accounts directory: `~/.codex/accounts/<name>.json`
- Active auth file: `~/.codex/auth.json`
- Current account marker: `~/.codex/current`

On Windows, switching copies the selected snapshot into `auth.json`.
On non-Windows systems, switching uses a symlink to the selected snapshot.
