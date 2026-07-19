#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");
const readline = require("node:readline/promises");
const net = require("node:net");
const WebSocket = require("ws");
const https = require("node:https");

const packageJsonPath = path.resolve(__dirname, "..", "package.json");
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

const codexDir = path.join(os.homedir(), ".codex");
const accountsDir = path.join(codexDir, "accounts");
const authPath = path.join(codexDir, "auth.json");
const currentNamePath = path.join(codexDir, "current");
const accountNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

function spawnCommand(cmd, args, options = {}) {
  let execName = cmd;
  let execArgs = args;

  if (process.platform === "win32") {
    execName = "cmd.exe";
    execArgs = ["/c", cmd, ...args];
  }

  return spawn(execName, execArgs, options);
}

function spawnCommandSync(cmd, args, options = {}) {
  let execName = cmd;
  let execArgs = args;

  if (process.platform === "win32") {
    execName = "cmd.exe";
    execArgs = ["/c", cmd, ...args];
  }

  return spawnSync(execName, execArgs, options);
}

function normalizeCliArgs(args) {
  if (args[0] !== "login") {
    return args;
  }

  const delimiterIndex = args.indexOf("--");
  if (delimiterIndex === -1) {
    return args;
  }

  return [...args.slice(0, delimiterIndex), ...args.slice(delimiterIndex + 1)];
}

function printHelp() {
  process.stdout.write(
    [
      "codex-switch",
      "",
      "Usage:",
      "  codex-switch save <name>",
      "  codex-switch login <name> [-- codex login args...]",
      "  codex-switch use [name]",
      "  codex-switch rm <name>",
      "  codex-switch list",
      "  codex-switch current",
      "  codex-switch usage [name]",
      "",
      "Flags:",
      "  -h, --help     Show this help",
      "  -v, --version  Show installed version",
      "",
      "Examples:",
      "  codex-switch save work",
      "  codex-switch login personal --with-api-key",
      "  codex-switch usage",
    ].join("\n") + "\n"
  );
}

function normalizeAccountName(rawName) {
  if (!rawName || typeof rawName !== "string" || rawName.trim() === "") {
    throw new Error("Account name is required.");
  }

  let trimmed = rawName.trim();
  if (trimmed.toLowerCase().endsWith(".json")) {
    trimmed = trimmed.substring(0, trimmed.length - 5);
  }

  if (!accountNamePattern.test(trimmed)) {
    throw new Error("Invalid account name. Allowed: letters, numbers, dot, underscore, hyphen.");
  }

  return trimmed;
}

function getAccountFilePath(accountName) {
  return path.join(accountsDir, `${accountName}.json`);
}

function getAuthAccountId(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    const content = fs.readFileSync(filePath, "utf8");
    const auth = JSON.parse(content);
    return auth.tokens?.account_id || null;
  } catch (err) {
    return null;
  }
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function getAccountNames() {
  if (!fs.existsSync(accountsDir)) {
    return [];
  }

  try {
    return fs.readdirSync(accountsDir)
      .filter(file => file.endsWith(".json"))
      .map(file => path.basename(file, ".json"))
      .sort();
  } catch (err) {
    return [];
  }
}

function getCurrentAccountName() {
  const liveAccountId = getAuthAccountId(authPath);

  if (fs.existsSync(currentNamePath) && liveAccountId) {
    try {
      const current = fs.readFileSync(currentNamePath, "utf8").trim();
      if (current) {
        const currentPath = getAccountFilePath(current);
        if (getAuthAccountId(currentPath) === liveAccountId) {
          return current;
        }
      }
    } catch (err) {
      // Ignore and proceed
    }
  }

  if (liveAccountId) {
    const accounts = getAccountNames();
    for (const name of accounts) {
      if (getAuthAccountId(getAccountFilePath(name)) === liveAccountId) {
        return name;
      }
    }
  }

  if (!fs.existsSync(authPath)) {
    return null;
  }

  try {
    const stats = fs.lstatSync(authPath);
    if (stats.isSymbolicLink()) {
      const targetPath = fs.readlinkSync(authPath);
      const resolvedTarget = path.resolve(codexDir, targetPath);
      const resolvedAccountsRoot = path.resolve(accountsDir);

      if (resolvedTarget.startsWith(resolvedAccountsRoot)) {
        return path.basename(resolvedTarget, ".json");
      }
    }
  } catch (err) {
    return null;
  }

  return null;
}

function setCurrentAccountName(accountName) {
  ensureDir(codexDir);
  fs.writeFileSync(currentNamePath, `${accountName}\n`, "utf8");
}

function clearCurrentAccountName() {
  if (fs.existsSync(currentNamePath)) {
    fs.unlinkSync(currentNamePath);
  }
}

function syncCurrentAccountSnapshot() {
  const current = getCurrentAccountName();
  if (!current) {
    return;
  }

  if (!fs.existsSync(authPath)) {
    return;
  }

  const destination = getAccountFilePath(current);
  ensureDir(accountsDir);
  fs.copyFileSync(authPath, destination);
}

function saveAccount(rawName, setCurrent = true) {
  const accountName = normalizeAccountName(rawName);
  if (!fs.existsSync(authPath)) {
    throw new Error(`Missing Codex auth file: ${authPath}`);
  }

  ensureDir(accountsDir);
  const destination = getAccountFilePath(accountName);
  fs.copyFileSync(authPath, destination);

  if (setCurrent) {
    setCurrentAccountName(accountName);
  }

  console.log(`\x1b[32mSaved current Codex auth as '${accountName}'.\x1b[0m`);
}

function useAccount(rawName) {
  const accountName = normalizeAccountName(rawName);
  const source = getAccountFilePath(accountName);
  if (!fs.existsSync(source)) {
    throw new Error(`Account '${accountName}' not found at ${source}`);
  }

  ensureDir(codexDir);
  ensureDir(accountsDir);
  syncCurrentAccountSnapshot();

  if (process.platform === "win32") {
    fs.copyFileSync(source, authPath);
  } else {
    try {
      const stats = fs.lstatSync(authPath);
      if (stats.isSymbolicLink() || stats.isFile()) {
        fs.unlinkSync(authPath);
      } else {
        fs.rmSync(authPath, { recursive: true, force: true });
      }
    } catch (err) {
      // Ignore if file or symlink does not exist
    }
    fs.symlinkSync(source, authPath);
  }

  setCurrentAccountName(accountName);
  console.log(`\x1b[32mSwitched Codex auth to '${accountName}'.\x1b[0m`);
}

function removeAccount(rawName) {
  const accountName = normalizeAccountName(rawName);
  const source = getAccountFilePath(accountName);
  if (!fs.existsSync(source)) {
    throw new Error(`Account '${accountName}' not found at ${source}`);
  }

  const current = getCurrentAccountName();
  if (current === accountName) {
    throw new Error(`Cannot remove active account '${accountName}'. Switch to another account first.`);
  }

  fs.unlinkSync(source);

  if (fs.existsSync(currentNamePath)) {
    const marker = fs.readFileSync(currentNamePath, "utf8").trim();
    if (marker === accountName) {
      clearCurrentAccountName();
    }
  }

  console.log(`\x1b[32mRemoved saved Codex account '${accountName}'.\x1b[0m`);
}

async function selectAccountInteractive() {
  const accounts = getAccountNames();
  if (accounts.length === 0) {
    throw new Error("No saved accounts. Run: codex-switch save <name>");
  }

  const current = getCurrentAccountName();
  console.log("\x1b[36mSelect account:\x1b[0m");

  for (let i = 0; i < accounts.length; i++) {
    const name = accounts[i];
    const marker = name === current ? "*" : " ";
    console.log(`[${i + 1}] ${marker} ${name}`);
  }

  if (!process.stdin.isTTY) {
    throw new Error("Interactive selection requires a TTY. Use: codex-switch use <name>");
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const choiceRaw = await rl.question("Enter number or account name: ");
    const choice = choiceRaw.trim();
    if (!choice) {
      throw new Error("No selection provided.");
    }

    const selectedIndex = parseInt(choice, 10);
    if (!isNaN(selectedIndex)) {
      if (selectedIndex < 1 || selectedIndex > accounts.length) {
        throw new Error("Selection out of range.");
      }
      return accounts[selectedIndex - 1];
    }

    if (accounts.includes(choice)) {
      return choice;
    }

    throw new Error("Invalid selection. Enter a number from the list or an exact account name.");
  } finally {
    rl.close();
  }
}

function getFileHash(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const content = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(content).digest("hex");
}

function loginAccount(rawName, loginArgs = []) {
  const accountName = normalizeAccountName(rawName);
  ensureDir(accountsDir);

  const uuid = crypto.randomUUID().replace(/-/g, "");
  const tempRoot = path.join(os.tmpdir(), `codex-switch-login-${uuid}`);
  const tempCodexDir = path.join(tempRoot, ".codex");
  const mainAuthBackupPath = path.join(tempRoot, "main-auth-backup.json");

  const originalMainAuthExists = fs.existsSync(authPath);

  try {
    ensureDir(tempCodexDir);
    if (originalMainAuthExists) {
      fs.copyFileSync(authPath, mainAuthBackupPath);
    }

    console.log(`\x1b[36mLaunching Codex login in isolated temp home for '${accountName}'...\x1b[0m`);

    const childEnv = { ...process.env };
    childEnv.HOME = tempRoot;
    childEnv.USERPROFILE = tempRoot;
    
    const appData = path.join(tempRoot, "AppData", "Roaming");
    const localAppData = path.join(tempRoot, "AppData", "Local");
    const xdgConfigHome = path.join(tempRoot, ".config");
    
    childEnv.APPDATA = appData;
    childEnv.LOCALAPPDATA = localAppData;
    childEnv.XDG_CONFIG_HOME = xdgConfigHome;
    
    const rootDrive = path.parse(tempRoot).root;
    childEnv.HOMEDRIVE = rootDrive.endsWith("\\") || rootDrive.endsWith("/") ? rootDrive.slice(0, -1) : rootDrive;
    childEnv.HOMEPATH = tempRoot.substring(rootDrive.length - 1);
    childEnv.CODEX_HOME = tempCodexDir;

    ensureDir(appData);
    ensureDir(localAppData);
    ensureDir(xdgConfigHome);

    const result = spawnCommandSync("codex", ["login", ...loginArgs], {
      stdio: "inherit",
      env: childEnv,
    });

    if (result.status !== 0) {
      throw new Error(`codex login failed with exit code ${result.status}`);
    }

    const candidateAuthPaths = [
      path.join(tempRoot, ".codex", "auth.json"),
      path.join(appData, ".codex", "auth.json"),
      path.join(localAppData, ".codex", "auth.json"),
      path.join(xdgConfigHome, ".codex", "auth.json"),
    ].filter(p => fs.existsSync(p));

    const discoveredAuthPaths = [];
    if (fs.existsSync(tempRoot)) {
      function scanDir(dir) {
        try {
          const files = fs.readdirSync(dir, { withFileTypes: true });
          for (const f of files) {
            const fullPath = path.join(dir, f.name);
            if (f.isDirectory()) {
              if (f.name === ".codex" || fullPath.includes(".codex")) {
                scanDir(fullPath);
              }
            } else if (f.name === "auth.json") {
              discoveredAuthPaths.push(fullPath);
            }
          }
        } catch (err) {
          // ignore
        }
      }
      scanDir(tempRoot);
    }

    const allCandidates = [...new Set([...candidateAuthPaths, ...discoveredAuthPaths])];

    if (allCandidates.length === 0 && fs.existsSync(authPath)) {
      let mainAuthChanged = true;
      if (originalMainAuthExists && fs.existsSync(mainAuthBackupPath)) {
        mainAuthChanged = getFileHash(authPath) !== getFileHash(mainAuthBackupPath);
      }
      if (mainAuthChanged) {
        allCandidates.push(authPath);
      }
    }

    if (allCandidates.length === 0) {
      throw new Error(`Login completed but no auth file was found anywhere under ${tempRoot}, and the main auth file did not change`);
    }

    fs.copyFileSync(allCandidates[0], getAccountFilePath(accountName));
    console.log(`\x1b[32mImported login as '${accountName}' without changing the active main-home account.\x1b[0m`);

  } finally {
    if (fs.existsSync(mainAuthBackupPath)) {
      fs.copyFileSync(mainAuthBackupPath, authPath);
    } else if (fs.existsSync(authPath) && !originalMainAuthExists) {
      fs.unlinkSync(authPath);
    }

    if (fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      } catch (err) {
        // ignore
      }
    }
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function connectWebSocketWithRetry(uri, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve, reject) => {
    function tryConnect() {
      if (Date.now() > deadline) {
        reject(new Error(`Failed to connect to Codex app-server at ${uri} (timeout)`));
        return;
      }

      const ws = new WebSocket(uri);

      ws.on("open", () => {
        resolve(ws);
      });

      ws.on("error", () => {
        ws.terminate();
        setTimeout(tryConnect, 200);
      });
    }

    tryConnect();
  });
}

function sendReceiveJsonRpc(ws, method, params = null, expectedId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error(`Timed out waiting for Codex app-server response for ${method}`));
    }, 10000);

    function onMessage(data) {
      try {
        const payload = JSON.parse(data.toString());
        if (payload.id === expectedId) {
          clearTimeout(timeout);
          ws.off("message", onMessage);
          if (payload.error) {
            reject(new Error(`Codex ${method} failed: ${payload.error.message}`));
          } else if (payload.result === undefined) {
            reject(new Error(`Codex ${method} returned no result payload.`));
          } else {
            resolve(payload.result);
          }
        }
      } catch (err) {
        // ignore
      }
    }

    ws.on("message", onMessage);

    const request = {
      jsonrpc: "2.0",
      id: expectedId,
      method,
      params,
    };
    ws.send(JSON.stringify(request));
  });
}

async function invokeCodexRateLimitsRead(accountPath) {
  if (!fs.existsSync(accountPath)) {
    throw new Error(`Account file not found: ${accountPath}`);
  }

  const uuid = crypto.randomUUID().replace(/-/g, "");
  const tempRoot = path.join(os.tmpdir(), `codex-switch-usage-${uuid}`);
  const tempCodexDir = path.join(tempRoot, ".codex");

  let appServerProcess = null;
  let ws = null;

  try {
    ensureDir(tempCodexDir);
    fs.copyFileSync(accountPath, path.join(tempCodexDir, "auth.json"));

    const port = await getFreePort();
    const listenUri = `ws://127.0.0.1:${port}`;

    const childEnv = { ...process.env };
    childEnv.HOME = tempRoot;
    childEnv.USERPROFILE = tempRoot;
    
    const appData = path.join(tempRoot, "AppData", "Roaming");
    const localAppData = path.join(tempRoot, "AppData", "Local");
    const xdgConfigHome = path.join(tempRoot, ".config");
    
    childEnv.APPDATA = appData;
    childEnv.LOCALAPPDATA = localAppData;
    childEnv.XDG_CONFIG_HOME = xdgConfigHome;
    
    const rootDrive = path.parse(tempRoot).root;
    childEnv.HOMEDRIVE = rootDrive.endsWith("\\") || rootDrive.endsWith("/") ? rootDrive.slice(0, -1) : rootDrive;
    childEnv.HOMEPATH = tempRoot.substring(rootDrive.length - 1);
    childEnv.CODEX_HOME = tempCodexDir;

    ensureDir(appData);
    ensureDir(localAppData);
    ensureDir(xdgConfigHome);

    appServerProcess = spawnCommand("codex", ["app-server", "--listen", `ws://127.0.0.1:${port}`], {
      env: childEnv,
    });

    appServerProcess.on("error", (err) => {
      // ignore
    });

    ws = await connectWebSocketWithRetry(listenUri, 10000);

    await sendReceiveJsonRpc(ws, "initialize", {
      clientInfo: {
        name: "codex-switch",
        title: null,
        version: "1.0.0",
      },
      capabilities: {
        experimentalApi: true,
        optOutNotificationMethods: [],
      },
    }, 1);

    const rateLimits = await sendReceiveJsonRpc(ws, "account/rateLimits/read", null, 2);

    return rateLimits;

  } finally {
    if (ws) {
      ws.terminate();
    }
    if (appServerProcess) {
      appServerProcess.kill("SIGKILL");
    }
    if (fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      } catch (err) {
        // ignore
      }
    }
  }
}

function fetchResetCredits(accountPath) {
  return new Promise((resolve) => {
    if (!fs.existsSync(accountPath)) {
      return resolve(null);
    }
    let auth;
    try {
      const content = fs.readFileSync(accountPath, "utf8");
      auth = JSON.parse(content);
    } catch (err) {
      return resolve(null);
    }

    const accessToken = auth.tokens?.access_token;
    const accountId = auth.tokens?.account_id;
    if (!accessToken || !accountId) {
      return resolve(null);
    }

    const options = {
      hostname: "chatgpt.com",
      path: "/backend-api/wham/rate-limit-reset-credits",
      method: "GET",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "ChatGPT-Account-ID": accountId,
        "originator": "Codex Desktop",
        "User-Agent": "codex-usage-local-script/3.0",
      },
      timeout: 10000,
    };

    const req = https.get(options, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        if (res.statusCode !== 200) {
          return resolve(null);
        }
        try {
          const parsed = JSON.parse(data);
          resolve(parsed.available_count !== undefined ? parsed.available_count : null);
        } catch (err) {
          resolve(null);
        }
      });
    });

    req.on("error", (err) => {
      resolve(null);
    });

    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

function getRateLimitSnapshots(rateLimitResult) {
  const snapshots = [];
  if (rateLimitResult.rateLimits) {
    if (Array.isArray(rateLimitResult.rateLimits)) {
      snapshots.push(...rateLimitResult.rateLimits);
    } else {
      snapshots.push(rateLimitResult.rateLimits);
    }
  }

  if (rateLimitResult.rateLimitsByLimitId) {
    for (const key of Object.keys(rateLimitResult.rateLimitsByLimitId)) {
      const val = rateLimitResult.rateLimitsByLimitId[key];
      if (val) {
        snapshots.push(val);
      }
    }
  }

  const seen = new Set();
  const uniqueSnapshots = [];
  for (const s of snapshots) {
    if (!s) continue;
    const str = JSON.stringify(s);
    if (!seen.has(str)) {
      seen.add(str);
      uniqueSnapshots.push(s);
    }
  }
  return uniqueSnapshots;
}

function getRateLimitWindow(rateLimitResult, preferredWindowMinutes) {
  const snapshots = getRateLimitSnapshots(rateLimitResult);
  const candidates = [];

  for (const snapshot of snapshots) {
    for (const window of [snapshot.primary, snapshot.secondary]) {
      if (window) {
        candidates.push({ snapshot, window });
      }
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const preferred = candidates.find(c => c.window.windowDurationMins === preferredWindowMinutes);
  if (preferred) {
    return preferred;
  }

  return candidates.sort((a, b) => b.window.windowDurationMins - a.window.windowDurationMins)[0];
}

function getResetCreditInfo(rateLimitResult) {
  const rlc = rateLimitResult && rateLimitResult.rateLimitResetCredits;
  if (!rlc) {
    return { count: null, expiresAtSeconds: null };
  }

  const rawCount = rlc.availableCount !== undefined ? rlc.availableCount : rlc.available_count;
  const count = rawCount !== undefined && rawCount !== null ? rawCount : null;

  const credits = Array.isArray(rlc.credits) ? rlc.credits : [];
  const pool = credits.filter((c) => (c.status || "available") === "available");
  const source = pool.length ? pool : credits;
  const expiries = source
    .map((c) => (c.expiresAt !== undefined ? c.expiresAt : c.expires_at))
    .filter((v) => v !== undefined && v !== null);
  const expiresAtSeconds = expiries.length ? Math.min(...expiries) : null;

  return { count, expiresAtSeconds };
}

function formatPercent(value) {
  if (Math.abs(value - Math.round(value)) < 0.05) {
    return Math.round(value).toString();
  }
  return value.toFixed(1);
}

function formatResetTime(unixSeconds) {
  if (unixSeconds === undefined || unixSeconds === null) {
    return "unknown";
  }

  const d = new Date(unixSeconds * 1000);
  const pad = (n) => n.toString().padStart(2, "0");
  
  const yyyy = d.getFullYear();
  const MM = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const HH = pad(d.getHours());
  const mm = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const offsetH = pad(Math.floor(Math.abs(offset) / 60));
  const offsetM = pad(Math.abs(offset) % 60);
  const zzz = `${sign}${offsetH}:${offsetM}`;

  return `${yyyy}-${MM}-${dd} ${HH}:${mm}:${ss} ${zzz}`;
}

function visibleLength(str) {
  return str.replace(/\x1b\[[0-9;]*m/g, "").length;
}

function padEndVisible(str, width) {
  const pad = width - visibleLength(str);
  return pad > 0 ? str + " ".repeat(pad) : str;
}

function colorForPercent(percent) {
  if (percent <= 10) return "\x1b[31m"; // red
  if (percent <= 50) return "\x1b[33m"; // yellow
  return "\x1b[32m";                     // green
}

function formatTimeRemainingShort(unixSeconds) {
  if (unixSeconds === undefined || unixSeconds === null) return "";
  const diffMs = unixSeconds * 1000 - Date.now();
  if (diffMs <= 0) return "now";
  const totalMinutes = Math.floor(diffMs / 60000);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) return `${hours}h ${minutes}m`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return `${days}d ${remHours}h`;
}

function formatDateOnly(unixSeconds) {
  if (unixSeconds === undefined || unixSeconds === null) return "";
  const d = new Date(unixSeconds * 1000);
  const pad = (n) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function drawUsageBar(percent, length = 20) {
  const filled = Math.max(0, Math.min(length, Math.round((percent / 100) * length)));
  const empty = length - filled;
  const color = colorForPercent(percent);
  const bar = `${color}${"█".repeat(filled)}\x1b[90m${"░".repeat(empty)}\x1b[0m`;
  return `[${bar}] ${color}${formatPercent(percent)}%\x1b[0m`;
}

async function getUsageReportData(accountName) {
  const accountPath = getAccountFilePath(accountName);
  const [rateLimitResult, httpResetsCount] = await Promise.all([
    invokeCodexRateLimitsRead(accountPath),
    fetchResetCredits(accountPath),
  ]);

  const weeklyWindow = getRateLimitWindow(rateLimitResult, 10080);
  const fiveHourWindow = getRateLimitWindow(rateLimitResult, 300);

  if (!weeklyWindow) {
    throw new Error("No usage window was returned by Codex.");
  }

  const hasFiveHour = !!(fiveHourWindow && fiveHourWindow.window.windowDurationMins === 300);

  // Reset credits: prefer the richer data embedded in the rate-limit payload
  // (count + credit expiry), falling back to the HTTP endpoint for the count.
  const creditInfo = getResetCreditInfo(rateLimitResult);
  const resetsRemaining =
    creditInfo.count !== null
      ? creditInfo.count
      : httpResetsCount !== null && httpResetsCount !== undefined
        ? httpResetsCount
        : null;

  return {
    name: accountName,
    plan: weeklyWindow.snapshot.planType || "unknown",
    weeklyPercent: Math.max(0, 100 - (weeklyWindow.window.usedPercent || 0)),
    weeklyResetSeconds: weeklyWindow.window.resetsAt,
    fiveHourPercent: hasFiveHour ? Math.max(0, 100 - (fiveHourWindow.window.usedPercent || 0)) : null,
    fiveHourResetSeconds: hasFiveHour ? fiveHourWindow.window.resetsAt : null,
    resetsRemaining,
    creditExpiresSeconds: creditInfo.expiresAtSeconds,
  };
}

function renderUsageDetail(data, isCurrent) {
  const marker = isCurrent ? " *" : "";
  console.log(`\nAccount: \x1b[1m${data.name}${marker}\x1b[0m  (plan: \x1b[36m${data.plan}\x1b[0m)\n`);

  const weeklyLabel = "Weekly:".padEnd(9);
  console.log(`  ${weeklyLabel} ${drawUsageBar(data.weeklyPercent)}`);
  const weeklyReset = formatResetTime(data.weeklyResetSeconds);
  const weeklyIn = formatTimeRemainingShort(data.weeklyResetSeconds);
  console.log(`             \x1b[90mresets ${weeklyReset} (in ${weeklyIn})\x1b[0m`);

  if (data.fiveHourPercent !== null) {
    const fiveHourLabel = "5h:".padEnd(9);
    console.log(`  ${fiveHourLabel} ${drawUsageBar(data.fiveHourPercent)}`);
    const fiveHourReset = formatResetTime(data.fiveHourResetSeconds);
    const fiveHourIn = formatTimeRemainingShort(data.fiveHourResetSeconds);
    console.log(`             \x1b[90mresets ${fiveHourReset} (in ${fiveHourIn})\x1b[0m`);
  }

  if (data.resetsRemaining !== null) {
    const color = data.resetsRemaining > 0 ? "\x1b[32m" : "\x1b[31m";
    console.log(`\n  Reset credits remaining: ${color}${data.resetsRemaining}\x1b[0m`);
  }
  if (data.creditExpiresSeconds !== null) {
    const days = Math.max(0, Math.ceil((data.creditExpiresSeconds * 1000 - Date.now()) / 86400000));
    const line = `  Credit expires: ${formatDateOnly(data.creditExpiresSeconds)} (in ${formatTimeRemainingShort(data.creditExpiresSeconds)})`;
    console.log(days <= 3 ? `\x1b[31m${line}\x1b[0m` : `\x1b[90m${line}\x1b[0m`);
  }
  console.log();
}

function renderUsageTable(rows, currentAccountName) {
  const hasFiveHour = rows.some((r) => r.data && r.data.fiveHourPercent !== null);
  const hasCreditExpiry = rows.some((r) => r.data && r.data.creditExpiresSeconds !== null);

  const percentCell = (p) => `${colorForPercent(p)}${formatPercent(p)}%\x1b[0m`;
  const resetsCell = (d) =>
    d.resetsRemaining === null
      ? "\x1b[90m-\x1b[0m"
      : d.resetsRemaining > 0
        ? `\x1b[32m${d.resetsRemaining}\x1b[0m`
        : `\x1b[31m${d.resetsRemaining}\x1b[0m`;
  const resetsInCell = (d) =>
    `\x1b[90m${formatTimeRemainingShort(d.weeklyResetSeconds) || "-"}\x1b[0m`;
  const creditExpiresCell = (d) => {
    if (d.creditExpiresSeconds === null) return "\x1b[90m-\x1b[0m";
    const days = Math.max(0, Math.ceil((d.creditExpiresSeconds * 1000 - Date.now()) / 86400000));
    return `${days <= 3 ? "\x1b[31m" : "\x1b[90m"}${formatDateOnly(d.creditExpiresSeconds)}\x1b[0m`;
  };

  const headers = ["Profile", "Plan", "Weekly"];
  if (hasFiveHour) headers.push("5h");
  headers.push("Resets", "Resets In");
  if (hasCreditExpiry) headers.push("Credit Expires");

  const allRows = rows.map((r) => {
    const isCurrent = r.name === currentAccountName;
    const profileLabel = r.name + (isCurrent ? " *" : "");
    const profileCell = isCurrent ? `\x1b[1m${profileLabel}\x1b[0m` : profileLabel;

    if (r.data) {
      const d = r.data;
      const cells = [profileCell, `\x1b[36m${d.plan}\x1b[0m`, percentCell(d.weeklyPercent)];
      if (hasFiveHour) {
        cells.push(d.fiveHourPercent !== null ? percentCell(d.fiveHourPercent) : "\x1b[90mN/A\x1b[0m");
      }
      cells.push(resetsCell(d), resetsInCell(d));
      if (hasCreditExpiry) cells.push(creditExpiresCell(d));
      return { cells };
    }

    const msg = r.error.length > 16 ? `${r.error.slice(0, 13)}...` : r.error;
    const cells = [profileCell, `\x1b[33m${msg}\x1b[0m`];
    while (cells.length < headers.length) cells.push("");
    return { cells };
  });

  const widths = headers.map((h, i) =>
    Math.max(h.length, ...allRows.map((row) => visibleLength(row.cells[i] || "")))
  );

  const sep = `+${widths.map((w) => "-".repeat(w + 2)).join("+")}+`;
  const headerLine = `| ${headers.map((h, i) => padEndVisible(h, widths[i])).join(" | ")} |`;

  console.log(sep);
  console.log(`\x1b[1m${headerLine}\x1b[0m`);
  console.log(sep);
  for (const row of allRows) {
    console.log(`| ${row.cells.map((c, i) => padEndVisible(c, widths[i])).join(" | ")} |`);
  }
  console.log(sep);
}

async function showUsage(rawName) {
  const current = getCurrentAccountName();
  const accounts = [];

  if (rawName) {
    accounts.push(normalizeAccountName(rawName));
  } else {
    accounts.push(...getAccountNames());
  }

  if (accounts.length === 0) {
    console.log("\x1b[33mNo saved Codex accounts. Run: codex-switch save <name>\x1b[0m");
    return;
  }

  for (const account of accounts) {
    const accountPath = getAccountFilePath(account);
    if (!fs.existsSync(accountPath)) {
      throw new Error(`Account '${account}' not found at ${accountPath}`);
    }
  }

  // Look up all accounts concurrently. Each account spins up its own isolated
  // codex app-server in a separate temp home, so there is no shared state and
  // they are safe to run in parallel. Results are printed in input order.
  const results = await Promise.allSettled(
    accounts.map((account) => getUsageReportData(account))
  );

  // Single account -> detailed view with progress bars.
  if (accounts.length === 1) {
    const result = results[0];
    if (result.status === "fulfilled") {
      renderUsageDetail(result.value, result.value.name === current);
    } else {
      const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
      console.log(`\x1b[33musage lookup failed for ${accounts[0]}: ${message}\x1b[0m`);
    }
    return;
  }

  // All accounts -> table view.
  const rows = accounts.map((name, i) => {
    const result = results[i];
    if (result.status === "fulfilled") {
      return { name, data: result.value };
    }
    const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
    return { name, data: null, error: message };
  });

  console.log(`\nScanning usage for ${accounts.length} saved accounts...\n`);
  renderUsageTable(rows, current);
}

function showAccounts() {
  const accounts = getAccountNames();
  if (accounts.length === 0) {
    console.log("\x1b[33mNo saved Codex accounts. Run: codex-switch save <name>\x1b[0m");
    return;
  }

  const current = getCurrentAccountName();
  for (const account of accounts) {
    const marker = account === current ? "*" : " ";
    console.log(`${marker} ${account}`);
  }
}

function showCurrent() {
  const current = getCurrentAccountName();
  if (current) {
    console.log(current);
  } else {
    console.log("\x1b[33mNo Codex account is active yet.\x1b[0m");
  }
}

async function main() {
  const args = normalizeCliArgs(process.argv.slice(2));

  if (args.length > 0 && ["--help", "-h"].includes(args[0])) {
    printHelp();
    return;
  }

  if (args.length > 0 && ["--version", "-v"].includes(args[0])) {
    process.stdout.write(`${packageJson.version}\n`);
    return;
  }

  if (args.length === 0) {
    printHelp();
    process.exit(1);
  }

  const command = args[0];
  const name = args[1];
  const extraArgs = args.slice(2);

  try {
    switch (command) {
      case "save": {
        if (!name) {
          throw new Error("Usage: codex-switch save <name>");
        }
        saveAccount(name);
        break;
      }
      case "use": {
        let targetName = name;
        if (!targetName) {
          targetName = await selectAccountInteractive();
        }
        useAccount(targetName);
        break;
      }
      case "login": {
        if (!name) {
          throw new Error("Usage: codex-switch login <name> [codex login args...]");
        }
        loginAccount(name, extraArgs);
        break;
      }
      case "rm": {
        if (!name) {
          throw new Error("Usage: codex-switch rm <name>");
        }
        removeAccount(name);
        break;
      }
      case "list": {
        showAccounts();
        break;
      }
      case "current": {
        showCurrent();
        break;
      }
      case "usage": {
        await showUsage(name);
        break;
      }
      default: {
        throw new Error(`Unknown command '${command}'`);
      }
    }
    process.exit(0);
  } catch (err) {
    console.error(`\x1b[31mError: ${err.message}\x1b[0m`);
    process.exit(1);
  }
}

main();
