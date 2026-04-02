# Codex Account Switcher (PowerShell)

A PowerShell account switcher for Codex that mirrors the workflow from `Sls0n/codex-account-switcher`:

- Save the current `~/.codex/auth.json` as a named snapshot
- Log into a new Codex account in an isolated temp home and import it as a saved account
- Switch to a saved account quickly
- Remove a saved account snapshot
- List saved accounts and mark the active one
- Show the current active account
- Show usage limits for one or all saved accounts without switching the active login
- Keep the active account snapshot in sync before switching away, so refreshed tokens are not lost on Windows

## Requirements

- PowerShell (`pwsh`)
- Codex auth file at `~/.codex/auth.json`

## Usage

```powershell
# Save current login as a named account
./set-codex-acc.ps1 save work

# Log into a new account safely without touching the main ~/.codex/auth.json
./set-codex-acc.ps1 login personal

# Pass through codex login flags if needed
./set-codex-acc.ps1 login api-key-account --with-api-key

# Switch to account by name
./set-codex-acc.ps1 use work

# Remove a saved account
./set-codex-acc.ps1 rm old-account

# Interactive picker (if no name is provided)
./set-codex-acc.ps1 use

# List all saved accounts (* = active)
./set-codex-acc.ps1 list

# Show the active account name
./set-codex-acc.ps1 current

# Show usage for all saved accounts (* = active)
./set-codex-acc.ps1 usage

# Show usage for one saved account
./set-codex-acc.ps1 usage work
```

If you expose this script behind a wrapper named `switch codex`, those become
`switch codex usage` and `switch codex usage work`.

## Storage

- Accounts directory: `~/.codex/accounts/<name>.json`
- Active auth file: `~/.codex/auth.json`
- Current account marker: `~/.codex/current`

On Windows, switching copies the selected snapshot into `auth.json`.
On non-Windows systems, switching uses a symlink to the selected snapshot.
Before switching, the script now syncs the currently active account back into its saved snapshot by matching `tokens.account_id`.
The `login` command runs `codex login` in a temporary isolated home, imports the created `auth.json` into `~/.codex/accounts/<name>.json`, then removes the temp home.
The `rm` command deletes `~/.codex/accounts/<name>.json` but refuses to remove the currently active account.
The `usage` command starts Codex app-server in a temporary isolated home for each saved account and reads that account's current rate-limit data without switching the main active login.
