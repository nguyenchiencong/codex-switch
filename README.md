# codex-switch

`codex-switch` is a cross-platform, npm-installable CLI for managing multiple Codex accounts.

It is written in pure Node.js, running natively and extremely quickly on macOS, Linux, and Windows without needing any shell scripts or extra interpreter runtimes like PowerShell.

## Features

- Save the current `~/.codex/auth.json` as a named account snapshot
- Log into a new Codex account in an isolated temp home and import it
- Switch active account quickly
- Remove saved account snapshots
- List saved accounts and mark the active one
- Show the current active account
- Show usage limits for one or all saved accounts without switching active login
- Sync the active account snapshot before switching away so refreshed tokens are kept

## Requirements

- Node.js 18+
- `codex` available on `PATH`
- Codex auth file at `~/.codex/auth.json` (for `save` and normal switching flows)

## Install

Local development in this repo:

```powershell
npm link
npm install -g .
```

## Usage

```powershell
# Save current login as a named account
codex-switch save work

# Log into a new account safely without touching main ~/.codex/auth.json
codex-switch login personal

# Pass through codex login flags if needed
codex-switch login api-key-account -- --with-api-key

# Switch to account by name
codex-switch use work

# Interactive picker (if no name is provided)
codex-switch use

# Remove a saved account
codex-switch rm old-account

# List all saved accounts (* = active)
codex-switch list

# Show active account name
codex-switch current

# Show usage for all saved accounts (* = active, includes 5h limit when available)
codex-switch usage

# Show usage for one saved account
codex-switch usage work
```

## Command Reference

Primary interface:

```text
codex-switch save <name>
codex-switch login <name> [-- codex login args...]
codex-switch use [name]
codex-switch rm <name>
codex-switch list
codex-switch current
codex-switch usage [name]
```

Utility flags:

- `codex-switch --help`
- `codex-switch --version`

## Storage

- Accounts directory: `~/.codex/accounts/<name>.json`
- Active auth file: `~/.codex/auth.json`
- Current account marker: `~/.codex/current`

On Windows, switching copies the selected snapshot into `auth.json`.
On non-Windows systems, switching uses a symlink to the selected snapshot.

Before switching, the current active account is synced back into its saved
snapshot by matching `tokens.account_id`.

The `login` command runs `codex login` in a temporary isolated home, imports the
created `auth.json` into `~/.codex/accounts/<name>.json`, then removes the temp
home.

The `rm` command deletes `~/.codex/accounts/<name>.json` but refuses to remove
the currently active account.

The `usage` command starts Codex app-server in a temporary isolated home for
each saved account and reads that account's rate-limit data without switching
the main active login. It always shows the weekly window and also shows the 5h
window when Codex exposes a 300-minute limit.

## Compatibility: direct PowerShell script usage

The PowerShell script remains supported during the migration to npm CLI:

```powershell
./set-codex-acc.ps1 save work
./set-codex-acc.ps1 login personal
./set-codex-acc.ps1 use work
./set-codex-acc.ps1 usage
./set-codex-acc.ps1 usage work
```

`codex-switch` is the recommended primary interface going forward.
