#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const root = __dirname;
const stateDir = path.join(root, "data", "openclaw");
const configPath = path.join(stateDir, "openclaw.json");
const tokenPath = path.join(stateDir, "gateway-token.txt");
const port = Number(process.env.OPENCLAW_GATEWAY_PORT || process.env.SERVER_PORT || 18789);
const publicOrigin = (process.env.OPENCLAW_PUBLIC_ORIGIN || "https://router.zesya.my.id").replace(/\/$/, "");

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("[launcher] Port tidak valid:", port);
  process.exit(1);
}

fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
process.env.OPENCLAW_STATE_DIR = stateDir;
process.env.OPENCLAW_CONFIG_PATH = configPath;
process.env.OPENCLAW_GATEWAY_PORT = String(port);

let token;
if (fs.existsSync(tokenPath)) {
  token = fs.readFileSync(tokenPath, "utf8").trim();
} else {
  token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(tokenPath, token + "\n", { mode: 0o600, flag: "wx" });
  console.log("\n[launcher] Gateway token dibuat. Simpan token ini dengan aman:");
  console.log(token);
  console.log("[launcher] Token juga tersimpan di data/openclaw/gateway-token.txt\n");
}

if (!token) {
  console.error("[launcher] File token kosong. Hapus file gateway-token.txt agar token baru dibuat.");
  process.exit(1);
}

if (!fs.existsSync(configPath)) {
  const config = {
    gateway: {
      mode: "local",
      port,
      bind: "lan",
      publicOrigin,
      auth: { mode: "token", token },
      controlUi: {
        enabled: true,
        allowedOrigins: [publicOrigin]
      }
    }
  };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}

const cli = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "openclaw.cmd" : "openclaw");
if (!fs.existsSync(cli)) {
  console.error("[launcher] OpenClaw belum terpasang. Jalankan: npm install --omit=dev");
  process.exit(1);
}

console.log("[launcher] Menjalankan OpenClaw Gateway");
console.log("[launcher] Port:", port);
console.log("[launcher] State:", stateDir);
console.log("[launcher] Public origin:", publicOrigin);

const child = spawn(cli, ["gateway", "--port", String(port), "--bind", "lan", "--auth", "token", "--token", token], {
  cwd: root,
  env: process.env,
  stdio: "inherit",
  shell: process.platform === "win32"
});

let stopping = false;
function stop(signal) {
  if (stopping) return;
  stopping = true;
  if (child && !child.killed) child.kill(signal);
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

child.on("error", (error) => {
  console.error("[launcher] Gagal menjalankan OpenClaw:", error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) console.log("[launcher] Gateway berhenti karena signal", signal);
  process.exit(code === null ? 1 : code);
});
