#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const tls = require("node:tls");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = __dirname;
const CONTROL_FILE = path.join(ROOT, "openclaw-ptero.json");
const DEFAULTS = {
  openclawVersion: "2026.12.13",
  domain: "router.zesya.my.id",
  publicUrl: "https://router.zesya.my.id",
  runtimeDirectory: "auto",
  stateDirectory: ".openclaw-data",
  certificateFile: "ssl/origin-cert.pem",
  privateKeyFile: "ssl/origin-key.pem"
};

function log(stage, message) {
  process.stdout.write("[OpenClaw Pterodactyl][" + stage + "] " + message + "\n");
}

function fail(message) {
  const error = new Error(message);
  error.isUserFacing = true;
  throw error;
}

function parseVersion(value) {
  const match = String(value || "").match(/v?(\d+)\.(\d+)\.(\d+)/);
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) } : null;
}

function supportedNode(value) {
  const v = parseVersion(value);
  if (!v) return false;
  if (v.major === 24) return v.minor >= 16;
  if (v.major === 26) return v.minor >= 1;
  return v.major >= 27;
}

function firstEnv(keys) {
  for (const key of keys) {
    const value = process.env[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function resolveGitVariables(env = process.env) {
  const pick = (keys) => {
    for (const key of keys) {
      const value = env[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  };
  return {
    repository: pick(["GIT_REPO_ADDRESS", "GIT_ADDRESS"]),
    branch: pick(["INSTALL_BRANCH", "BRANCH"]),
    username: pick(["GIT_USERNAME", "USERNAME"]),
    token: pick(["GIT_ACCESS_TOKEN", "ACCESS_TOKEN"])
  };
}

function detectAllocationPort(env = process.env) {
  const keys = ["SERVER_PORT", "P_SERVER_PORT", "SERVER_PORT_1", "ALLOCATED_PORT", "PTERODACTYL_SERVER_PORT", "PORT"];
  for (const key of keys) {
    const raw = env[key];
    if (!raw) continue;
    const port = Number(raw);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) return { port, source: key };
  }
  return null;
}

function findExecutable(name) {
  const pathValue = process.env.PATH || "";
  const suffixes = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const part of pathValue.split(path.delimiter)) {
    if (!part) continue;
    for (const suffix of suffixes) {
      const candidate = path.join(part, name + suffix);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch (_) {}
    }
  }
  return null;
}

function canWrite(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const probe = path.join(directory, ".openclaw-write-test-" + process.pid);
  fs.writeFileSync(probe, "ok", { flag: "wx", mode: 0o600 });
  fs.unlinkSync(probe);
}

function atomicWrite(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + ".tmp-" + process.pid;
  fs.writeFileSync(temp, content, { mode });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, mode); } catch (_) {}
}

function ensureRootManifest() {
  const manifest = path.join(ROOT, "package.json");
  if (fs.existsSync(manifest)) return;
  const compatibilityManifest = {
    name: "openclaw-ptero",
    version: "1.1.0",
    private: true,
    description: "Bootstrap-compatible OpenClaw Gateway deployment for Pterodactyl",
    main: "index.js",
    scripts: { start: "node index.js", test: "node --test" },
    engines: { node: ">=24.16.0 <25 || >=26.1.0" }
  };
  atomicWrite(manifest, JSON.stringify(compatibilityManifest, null, 2) + "\n", 0o600);
  log("BOOTSTRAP", "Root compatibility package.json dibuat otomatis.");
}

function readControlFile() {
  if (!fs.existsSync(CONTROL_FILE)) {
    atomicWrite(CONTROL_FILE, JSON.stringify(DEFAULTS, null, 2) + "\n", 0o600);
    log("BOOTSTRAP", "openclaw-ptero.json dibuat dengan domain awal router.zesya.my.id.");
    return { ...DEFAULTS };
  }
  let supplied;
  try {
    supplied = JSON.parse(fs.readFileSync(CONTROL_FILE, "utf8"));
  } catch (error) {
    fail("openclaw-ptero.json bukan JSON yang valid: " + error.message + ". Perbaiki file tersebut; file tidak ditimpa.");
  }
  const config = { ...DEFAULTS, ...supplied };
  if (!/^[0-9A-Za-z._-]+$/.test(String(config.openclawVersion))) fail("openclawVersion tidak valid di openclaw-ptero.json.");
  const url = new URL(String(config.publicUrl));
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    fail("publicUrl harus berupa origin HTTPS, contoh https://router.zesya.my.id (tanpa path).");
  }
  const domain = String(config.domain || url.hostname).toLowerCase();
  if (domain !== url.hostname.toLowerCase()) fail("domain dan hostname pada publicUrl harus sama.");
  config.domain = domain;
  config.publicUrl = url.origin;
  return config;
}

function resolvePath(configured, fallback) {
  const value = String(configured || fallback);
  return path.isAbsolute(value) ? value : path.resolve(ROOT, value);
}

function ensureSslPlaceholders(certFile, keyFile) {
  fs.mkdirSync(path.dirname(certFile), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
  for (const file of [certFile, keyFile]) {
    if (!fs.existsSync(file)) fs.writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  }
}

function validateTls(certFile, keyFile, domain) {
  if (!fs.existsSync(certFile) || !fs.existsSync(keyFile)) return { ready: false, reason: "File sertifikat atau private key belum dibuat." };
  const certPem = fs.readFileSync(certFile, "utf8");
  const keyPem = fs.readFileSync(keyFile, "utf8");
  if (!certPem.trim() || !keyPem.trim()) return { ready: false, reason: "Placeholder SSL masih kosong." };
  if (!certPem.includes("-----BEGIN CERTIFICATE-----")) fail("Sertifikat tidak berformat PEM CERTIFICATE.");
  if (!keyPem.includes("-----BEGIN") || !keyPem.includes("PRIVATE KEY-----")) fail("Private key tidak berformat PEM.");
  const certificate = new crypto.X509Certificate(certPem);
  const key = crypto.createPrivateKey(keyPem);
  const certPublic = certificate.publicKey.export({ type: "spki", format: "der" });
  const keyPublic = crypto.createPublicKey(key).export({ type: "spki", format: "der" });
  if (certPublic.length !== keyPublic.length || !crypto.timingSafeEqual(certPublic, keyPublic)) fail("Certificate dan private key tidak cocok.");
  if (!certificate.checkHost(domain)) fail("Sertifikat tidak mencakup domain " + domain + ".");
  const now = Date.now();
  if (now < Date.parse(certificate.validFrom)) fail("Sertifikat belum berlaku.");
  if (now > Date.parse(certificate.validTo)) fail("Sertifikat sudah kedaluwarsa.");
  tls.createSecureContext({ key: keyPem, cert: certPem, minVersion: "TLSv1.2" });
  return { ready: true, certPem, keyPem, validTo: certificate.validTo };
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || ROOT,
      env: options.env || process.env,
      stdio: options.stdio || "inherit",
      windowsHide: true
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(command + " gagal (exit=" + code + ", signal=" + signal + ")."));
    });
  });
}

function npmVersion(npmPath) {
  const result = spawnSync(npmPath, ["--version"], { encoding: "utf8", timeout: 10000 });
  if (result.error || result.status !== 0) return null;
  return parseVersion(result.stdout.trim());
}

function npmSupportsAllowScripts(v) {
  if (!v) return false;
  return v.major > 11 || (v.major === 11 && v.minor >= 16);
}

function runtimePath(config) {
  if (config.runtimeDirectory && config.runtimeDirectory !== "auto") return resolvePath(config.runtimeDirectory, config.runtimeDirectory);
  const temporary = path.join(os.tmpdir(), "openclaw-ptero-runtime");
  try {
    canWrite(path.dirname(temporary));
    return temporary;
  } catch (_) {
    log("WARNING", "Direktori sementara tidak dapat ditulis; runtime memakai fallback .openclaw-runtime di direktori server.");
    return path.join(ROOT, ".openclaw-runtime");
  }
}

function installedRuntimeVersion(directory) {
  const manifest = path.join(directory, "node_modules", "openclaw", "package.json");
  const entry = path.join(directory, "node_modules", "openclaw", "openclaw.mjs");
  try {
    const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
    return fs.existsSync(entry) ? pkg.version : null;
  } catch (_) {
    return null;
  }
}

async function installOpenClaw(runtime, version, npmPath, npmVer) {
  const parent = path.dirname(runtime);
  canWrite(parent);
  const staging = runtime + ".staging-" + process.pid;
  const previous = runtime + ".previous";
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  atomicWrite(path.join(staging, "package.json"), JSON.stringify({
    name: "openclaw-ptero-runtime",
    version: "1.0.0",
    private: true
  }, null, 2) + "\n", 0o600);

  const args = [
    "install", "--prefix", staging, "--omit=dev",
    "--no-audit", "--no-fund", "--no-progress",
    "openclaw@" + version
  ];
  if (npmSupportsAllowScripts(npmVer)) args.splice(args.length - 1, 0, "--allow-scripts=openclaw");

  log("INSTALL", "Memasang OpenClaw " + version + " dari distribusi npm resmi. Git dan curl tidak diperlukan.");
  try {
    await run(npmPath, args, { cwd: ROOT });
    const actual = installedRuntimeVersion(staging);
    if (!actual || actual !== version) fail("Validasi instalasi gagal: paket OpenClaw tidak ditemukan atau versinya tidak sesuai.");
    fs.rmSync(previous, { recursive: true, force: true });
    if (fs.existsSync(runtime)) fs.renameSync(runtime, previous);
    try {
      fs.renameSync(staging, runtime);
    } catch (error) {
      if (fs.existsSync(previous) && !fs.existsSync(runtime)) fs.renameSync(previous, runtime);
      throw error;
    }
    fs.rmSync(previous, { recursive: true, force: true });
    log("INSTALL", "OpenClaw " + actual + " terpasang dan tervalidasi.");
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (installedRuntimeVersion(runtime)) {
      log("WARNING", "Pemasangan versi baru gagal; runtime lama dipertahankan dan akan dipakai. Detail: " + error.message);
      return;
    }
    throw error;
  }
}

async function ensureRuntime(config) {
  const npmPath = findExecutable("npm");
  if (!npmPath) fail("npm tidak ditemukan pada PATH Egg. Bootstrap tidak dapat memasang paket OpenClaw.");
  const nVer = npmVersion(npmPath);
  if (!nVer) fail("npm ditemukan tetapi tidak dapat dijalankan.");
  const requested = String(config.openclawVersion);
  const runtime = runtimePath(config);
  let installed = installedRuntimeVersion(runtime);
  if (installed !== requested) {
    await installOpenClaw(runtime, requested, npmPath, nVer);
    installed = installedRuntimeVersion(runtime);
  }
  if (!installed) fail("OpenClaw tidak tersedia setelah instalasi.");
  return { runtime, npmPath, npmVersion: nVer, installedVersion: installed };
}

async function freeLocalPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && address.port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function saveGatewayConfig(stateDir, config, port) {
  const configPath = path.join(stateDir, "openclaw.json");
  const tokenPath = path.join(stateDir, "gateway-token.txt");
  let gatewayToken = "";
  if (fs.existsSync(configPath)) {
    try {
      const current = JSON.parse(fs.readFileSync(configPath, "utf8"));
      gatewayToken = current && current.gateway && current.gateway.auth && current.gateway.auth.token || "";
    } catch (error) {
      const backup = configPath + ".invalid-" + Date.now() + ".bak";
      fs.copyFileSync(configPath, backup);
      fail("Konfigurasi OpenClaw tidak valid JSON. Backup disimpan di " + backup + ". Perbaiki konfigurasi sebelum lanjut: " + error.message);
    }
  }
  if (!gatewayToken && fs.existsSync(tokenPath)) gatewayToken = fs.readFileSync(tokenPath, "utf8").trim();
  if (!gatewayToken) gatewayToken = crypto.randomBytes(32).toString("hex");

  let openclawConfig = { gateway: {} };
  if (fs.existsSync(configPath)) openclawConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  openclawConfig.gateway = openclawConfig.gateway || {};
  openclawConfig.gateway.mode = "local";
  openclawConfig.gateway.bind = "loopback";
  openclawConfig.gateway.port = port;
  openclawConfig.gateway.publicOrigin = config.publicUrl;
  openclawConfig.gateway.auth = {
    ...(openclawConfig.gateway.auth || {}),
    mode: "token",
    token: gatewayToken,
    allowTailscale: false
  };
  openclawConfig.gateway.trustedProxies = ["127.0.0.1", "::1"];
  openclawConfig.gateway.controlUi = {
    ...(openclawConfig.gateway.controlUi || {}),
    enabled: true,
    allowedOrigins: [config.publicUrl]
  };
  const next = JSON.stringify(openclawConfig, null, 2) + "\n";
  if (fs.existsSync(configPath)) {
    const old = fs.readFileSync(configPath, "utf8");
    if (old !== next) {
      const backup = configPath + ".bak";
      fs.copyFileSync(configPath, backup);
      log("CONFIG", "Backup konfigurasi sebelumnya: " + backup);
    }
  }
  atomicWrite(configPath, next, 0o600);
  atomicWrite(tokenPath, gatewayToken + "\n", 0o600);
  return { configPath, tokenPath, gatewayToken };
}

function gatewayEnv(runtime, stateDir, configPath) {
  const env = { ...process.env };
  env.OPENCLAW_HOME = ROOT;
  env.OPENCLAW_STATE_DIR = stateDir;
  env.OPENCLAW_CONFIG_PATH = configPath;
  env.OPENCLAW_WORKSPACE_DIR = env.OPENCLAW_WORKSPACE_DIR || path.join(stateDir, "workspace");
  env.OPENCLAW_DISABLE_BONJOUR = "1";
  env.PATH = path.join(runtime, "node_modules", ".bin") + path.delimiter + (env.PATH || "");
  return env;
}

async function waitForGateway(port, child, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) fail("OpenClaw Gateway berhenti sebelum siap (exit " + child.exitCode + "). Periksa log di atas.");
    const connected = await new Promise((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port });
      socket.setTimeout(700);
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => resolve(false));
      socket.once("timeout", () => { socket.destroy(); resolve(false); });
    });
    if (connected) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  fail("Gateway tidak membuka port loopback dalam 60 detik. Periksa log OpenClaw di atas.");
}

function makeProxyOptions(req, gatewayPort, externalPort) {
  const headers = { ...req.headers };
  delete headers["x-forwarded-for"];
  delete headers["x-forwarded-host"];
  delete headers["x-forwarded-proto"];
  delete headers["x-real-ip"];
  headers.host = req.headers.host || "127.0.0.1:" + gatewayPort;
  headers["x-forwarded-for"] = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  headers["x-forwarded-proto"] = "https";
  headers["x-forwarded-host"] = req.headers.host || "";
  headers["x-forwarded-port"] = String(externalPort);
  return {
    hostname: "127.0.0.1",
    port: gatewayPort,
    method: req.method,
    path: req.url,
    headers,
    agent: false
  };
}

function createHttpsProxy(gatewayPort, externalPort, config, tlsInfo) {
  const server = https.createServer({
    key: tlsInfo.keyPem,
    cert: tlsInfo.certPem,
    minVersion: "TLSv1.2"
  }, (req, res) => {
    const proxyReq = http.request(makeProxyOptions(req, gatewayPort, externalPort), (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.statusMessage, proxyRes.headers);
      proxyRes.pipe(res);
    });
    proxyReq.setTimeout(120000, () => proxyReq.destroy(new Error("upstream timeout")));
    proxyReq.on("error", (error) => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
        res.end("OpenClaw Gateway upstream error: " + error.message);
      } else res.destroy(error);
    });
    req.pipe(proxyReq);
  });

  server.on("upgrade", (req, socket, head) => {
    const proxyReq = http.request(makeProxyOptions(req, gatewayPort, externalPort));
    proxyReq.on("upgrade", (proxyRes, upstream, upstreamHead) => {
      const status = "HTTP/" + proxyRes.httpVersion + " " + proxyRes.statusCode + " " + proxyRes.statusMessage + "\r\n";
      const responseHeaders = Object.entries(proxyRes.headers)
        .filter((entry) => entry[1] !== undefined)
        .map((entry) => entry[0] + ": " + entry[1] + "\r\n").join("");
      socket.write(status + responseHeaders + "\r\n");
      if (upstreamHead && upstreamHead.length) socket.write(upstreamHead);
      if (head && head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
      socket.on("error", () => upstream.destroy());
      upstream.on("error", () => socket.destroy());
    });
    proxyReq.on("response", (response) => {
      socket.end("HTTP/1.1 " + (response.statusCode || 502) + " " + (response.statusMessage || "Bad Gateway") + "\r\n\r\n");
    });
    proxyReq.on("error", () => socket.destroy());
    proxyReq.end();
  });
  server.on("clientError", (_error, socket) => {
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  });
  return server;
}

async function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
}

async function start() {
  ensureRootManifest();
  log("PREFLIGHT", "Node " + process.version + " | platform=" + process.platform + " | arch=" + process.arch);
  if (!supportedNode(process.version)) {
    fail("Versi Node " + process.version + " tidak didukung. Gunakan Node 24.16.0+ pada jalur 24.x atau Node 26.1.0+ (versi patch keamanan terbaru disarankan).");
  }
  const control = readControlFile();
  const stateDir = resolvePath(control.stateDirectory, DEFAULTS.stateDirectory);
  canWrite(ROOT);
  canWrite(path.dirname(stateDir));
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(stateDir, 0o700); } catch (_) {}
  process.env.OPENCLAW_STATE_DIR = stateDir;
  process.env.OPENCLAW_CONFIG_PATH = path.join(stateDir, "openclaw.json");

  const git = findExecutable("git");
  const shell = process.env.SHELL || (process.platform === "win32" ? "cmd.exe" : "/bin/sh");
  log("PREFLIGHT", "npm=" + (findExecutable("npm") || "tidak ditemukan") + " | git=" + (git || "tidak tersedia (tidak dibutuhkan)") + " | shell=" + shell);
  log("PREFLIGHT", "GitHub env aliases detected: " + (resolveGitVariables().repository ? "repository value tersedia pada Egg" : "tidak tersedia pada process; clone wrapper ditangani oleh Egg"));
  log("PREFLIGHT", "State persisten: " + stateDir);
  log("PREFLIGHT", "Runtime sementara: " + runtimePath(control));

  const runtime = await ensureRuntime(control);
  log("PREFLIGHT", "OpenClaw " + runtime.installedVersion + " | npm " + runtime.npmVersion.major + "." + runtime.npmVersion.minor + "." + runtime.npmVersion.patch);

  const gatewayPort = await freeLocalPort();
  const gatewayConfig = saveGatewayConfig(stateDir, control, gatewayPort);
  const binary = path.join(runtime.runtime, "node_modules", "openclaw", "openclaw.mjs");
  const child = spawn(process.execPath, [binary, "gateway", "--port", String(gatewayPort), "--bind", "loopback"], {
    cwd: ROOT,
    env: gatewayEnv(runtime.runtime, stateDir, gatewayConfig.configPath),
    stdio: "inherit"
  });

  let proxy = null;
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    log("STOP", "Menghentikan HTTPS proxy dan Gateway...");
    if (proxy) {
      try { proxy.close(); } catch (_) {}
    }
    if (child && child.exitCode === null) {
      child.kill(signal || "SIGTERM");
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 8000);
      timer.unref();
    }
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  child.once("error", (error) => {
    log("ERROR", "Tidak dapat menjalankan Gateway: " + error.message);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    if (stopping) {
      log("STOP", "Gateway berhenti dengan bersih.");
      process.exit(0);
      return;
    }
    log("ERROR", "Gateway berhenti (exit=" + code + ", signal=" + signal + ").");
    process.exit(code === 0 ? 0 : (code || 1));
  });

  await waitForGateway(gatewayPort, child);
  log("GATEWAY", "Gateway aktif pada loopback port " + gatewayPort + ". Token tersimpan privat di " + gatewayConfig.tokenPath + ".");

  const certFile = resolvePath(control.certificateFile, DEFAULTS.certificateFile);
  const keyFile = resolvePath(control.privateKeyFile, DEFAULTS.privateKeyFile);
  ensureSslPlaceholders(certFile, keyFile);
  try {
    const tlsInfo = validateTls(certFile, keyFile, control.domain);
    if (!tlsInfo.ready) {
      log("SSL", tlsInfo.reason);
      log("ACTION", "Isi " + certFile + " dan " + keyFile + " dengan sertifikat valid untuk " + control.domain + ", lalu Stop dan Start ulang.");
      log("SECURITY", "Gateway masih hanya mendengarkan di loopback; tidak ada HTTP publik tanpa TLS.");
      return;
    }
    const allocation = detectAllocationPort();
    if (!allocation) {
      log("SSL", "Sertifikat valid, tetapi port alokasi tidak ditemukan.");
      log("ACTION", "Egg harus menyediakan SERVER_PORT (atau alias port alokasi yang didukung). Tidak ada port yang ditebak.");
      return;
    }
    proxy = createHttpsProxy(gatewayPort, allocation.port, control, tlsInfo);
    await listen(proxy, allocation.port);
    log("HTTPS", "Reverse proxy HTTPS aktif: " + control.publicUrl + " -> 127.0.0.1:" + gatewayPort + " -> allocation " + allocation.port + " (" + allocation.source + ").");
    log("HTTPS", "WebSocket dan HTTP diteruskan; forwarded headers ditulis ulang oleh proxy.");
    log("SECURITY", "Token Gateway tidak dicetak ke console. Baca file token melalui File Manager bila dibutuhkan.");
  } catch (error) {
    log("SSL", "Validasi/pemasangan HTTPS gagal: " + error.message);
    log("SECURITY", "Gateway tetap loopback-only. Perbaiki konfigurasi SSL lalu restart.");
  }
}

if (require.main === module) {
  start().catch((error) => {
    log("FATAL", error.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  parseVersion,
  supportedNode,
  resolveGitVariables,
  detectAllocationPort,
  npmSupportsAllowScripts,
  validateTls
};
