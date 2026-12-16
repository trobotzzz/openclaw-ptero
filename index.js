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
const { loadExternalStorage } = require("./external-storage.js");

const ROOT = __dirname;
const CONTROL_FILE = path.join(ROOT, "openclaw-ptero.json");
const DEFAULTS = {
  openclawVersion: "2026.12.13",
  domain: "domain-anda.example",
  publicUrl: "https://domain-anda.example",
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
  return false;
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
  const keys = ["SERVER_PORT", "P_SERVER_PORT", "SERVER_PORT_1", "ALLOCATED_PORT", "PTERODACTYL_SERVER_PORT"];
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
    version: "1.2.0",
    private: true,
    description: "Penerapan OpenClaw Gateway melalui Pterodactyl",
    main: "index.js",
    scripts: { start: "node index.js", test: "node --test" },
    engines: { node: ">=24.16.0 <25 || >=26.1.0" }
  };
  atomicWrite(manifest, JSON.stringify(compatibilityManifest, null, 2) + "\n", 0o600);
  log("BOOTSTRAP", "File package.json awal berhasil dibuat.");
}

function readControlFile() {
  if (!fs.existsSync(CONTROL_FILE)) {
    atomicWrite(CONTROL_FILE, JSON.stringify(DEFAULTS, null, 2) + "\n", 0o600);
    log("BOOTSTRAP", "File openclaw-ptero.json dibuat. Ganti domain contoh dengan domain milikmu.");
    return { ...DEFAULTS };
  }
  let supplied;
  try {
    supplied = JSON.parse(fs.readFileSync(CONTROL_FILE, "utf8"));
  } catch (error) {
    fail("openclaw-ptero.json bukan JSON yang valid: " + error.message + ". Perbaiki format file sebelum menjalankan ulang server.");
  }
  const config = { ...DEFAULTS, ...supplied };
  if (!/^[0-9A-Za-z._-]+$/.test(String(config.openclawVersion))) fail("openclawVersion pada openclaw-ptero.json tidak valid.");
  const url = new URL(String(config.publicUrl));
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    fail("publicUrl harus berupa origin HTTPS, contoh https://domain-anda.example (tanpa path).");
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
  if (!certPem.includes("-----BEGIN CERTIFICATE-----")) fail("Sertifikat bukan berformat PEM CERTIFICATE.");
  if (!keyPem.includes("-----BEGIN") || !keyPem.includes("PRIVATE KEY-----")) fail("Private key bukan berformat PEM.");
  const certificate = new crypto.X509Certificate(certPem);
  const key = crypto.createPrivateKey(keyPem);
  const certPublic = certificate.publicKey.export({ type: "spki", format: "der" });
  const keyPublic = crypto.createPublicKey(key).export({ type: "spki", format: "der" });
  if (certPublic.length !== keyPublic.length || !crypto.timingSafeEqual(certPublic, keyPublic)) fail("Sertifikat dan private key tidak cocok.");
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
    log("PERINGATAN", "Direktori sementara tidak dapat ditulis. Runtime memakai lokasi cadangan .openclaw-runtime di direktori server.");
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

  log("PEMASANGAN", "Memasang OpenClaw " + version + " dari paket resmi npm.");
  try {
    await run(npmPath, args, { cwd: ROOT });
    const actual = installedRuntimeVersion(staging);
    if (!actual || actual !== version) fail("Pemeriksaan instalasi gagal: paket OpenClaw tidak ditemukan atau versinya tidak sesuai.");
    fs.rmSync(previous, { recursive: true, force: true });
    if (fs.existsSync(runtime)) fs.renameSync(runtime, previous);
    try {
      fs.renameSync(staging, runtime);
    } catch (error) {
      if (fs.existsSync(previous) && !fs.existsSync(runtime)) fs.renameSync(previous, runtime);
      throw error;
    }
    fs.rmSync(previous, { recursive: true, force: true });
    log("INSTALL", "OpenClaw " + actual + " berhasil dipasang dan diperiksa.");
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (installedRuntimeVersion(runtime)) {
      log("PERINGATAN", "Pemasangan versi baru gagal. Versi sebelumnya tetap digunakan. Detail: " + error.message);
      return;
    }
    throw error;
  }
}

async function ensureRuntime(config) {
  const npmPath = findExecutable("npm");
  if (!npmPath) fail("npm tidak ditemukan pada PATH server. OpenClaw tidak dapat dipasang tanpa npm.");
  const nVer = npmVersion(npmPath);
  if (!nVer) fail("npm ditemukan, tetapi tidak dapat dijalankan.");
  const requested = String(config.openclawVersion);
  const runtime = runtimePath(config);
  let installed = installedRuntimeVersion(runtime);
  if (installed !== requested) {
    await installOpenClaw(runtime, requested, npmPath, nVer);
    installed = installedRuntimeVersion(runtime);
  }
  if (!installed) fail("OpenClaw belum tersedia setelah proses pemasangan.");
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

function saveGatewayConfig(stateDir, config, port, externalStorage) {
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
      fail("Konfigurasi OpenClaw bukan JSON yang valid. Salinan pengaman disimpan di " + backup + ". Perbaiki file tersebut sebelum melanjutkan: " + error.message);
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

  openclawConfig.storage = openclawConfig.storage || {};
  openclawConfig.storage.locations = openclawConfig.storage.locations || {};
  if (externalStorage && externalStorage.enabled) {
    const location = {
      provider: "r2",
      settings: {
        accountId: externalStorage.config.accountId,
        bucket: externalStorage.config.bucket,
        prefix: externalStorage.config.prefix || undefined,
        accessKeyId: { source: "env", provider: "default", id: "R2_ACCESS_KEY_ID" },
        secretAccessKey: { source: "env", provider: "default", id: "R2_SECRET_ACCESS_KEY" }
      },
      encryption: {
        passphrase: { source: "env", provider: "default", id: "OPENCLAW_STORAGE_PASSPHRASE" }
      }
    };
    if (externalStorage.config.jurisdiction) location.settings.jurisdiction = externalStorage.config.jurisdiction;
    openclawConfig.storage.locations.offsite = location;
  } else {
    delete openclawConfig.storage.locations.offsite;
  }
  if (!Object.keys(openclawConfig.storage.locations).length) delete openclawConfig.storage.locations;
  if (!Object.keys(openclawConfig.storage).length) delete openclawConfig.storage;
  const next = JSON.stringify(openclawConfig, null, 2) + "\n";
  if (fs.existsSync(configPath)) {
    const old = fs.readFileSync(configPath, "utf8");
    if (old !== next) {
      const backup = configPath + ".bak";
      fs.copyFileSync(configPath, backup);
      log("KONFIGURASI", "Cadangan konfigurasi sebelumnya: " + backup);
    }
  }
  atomicWrite(configPath, next, 0o600);
  atomicWrite(tokenPath, gatewayToken + "\n", 0o600);
  return { configPath, tokenPath, gatewayToken };
}

function gatewayEnv(runtime, stateDir, configPath, externalStorage) {
  const env = { ...process.env };
  env.OPENCLAW_HOME = ROOT;
  env.OPENCLAW_STATE_DIR = stateDir;
  env.OPENCLAW_CONFIG_PATH = configPath;
  env.OPENCLAW_WORKSPACE_DIR = env.OPENCLAW_WORKSPACE_DIR || path.join(stateDir, "workspace");
  env.OPENCLAW_DISABLE_BONJOUR = "1";
  env.PATH = path.join(runtime, "node_modules", ".bin") + path.delimiter + (env.PATH || "");
  if (externalStorage && externalStorage.enabled && externalStorage.secrets) {
    env.R2_ACCESS_KEY_ID = externalStorage.secrets.accessKeyId;
    env.R2_SECRET_ACCESS_KEY = externalStorage.secrets.secretAccessKey;
    env.OPENCLAW_STORAGE_PASSPHRASE = externalStorage.secrets.encryptionPassphrase;
  } else {
    delete env.R2_ACCESS_KEY_ID;
    delete env.R2_SECRET_ACCESS_KEY;
    delete env.OPENCLAW_STORAGE_PASSPHRASE;
  }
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
  fail("Gateway tidak membuka port loopback dalam 60 detik. Periksa pesan OpenClaw sebelumnya di Console.");
}

async function runOpenClawCli(runtime, args, env) {
  const binary = path.join(runtime, "node_modules", "openclaw", "openclaw.mjs");
  if (!fs.existsSync(binary)) fail("Berkas perintah OpenClaw tidak ditemukan: " + binary);
  await run(process.execPath, [binary, ...args], { cwd: ROOT, env, stdio: "inherit" });
}

async function prepareExternalStorage(runtime, externalStorage, env) {
  if (!externalStorage || !externalStorage.enabled) {
    log("PENYIMPANAN", "Penyimpanan server Pterodactyl digunakan. Cadangan di luar server belum diaktifkan.");
    return;
  }

  const markerPath = externalStorage.initMarkerPath;
  let previousFingerprint = "";
  try {
    const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    previousFingerprint = String(marker.fingerprint || "");
  } catch (_) {}

  if (previousFingerprint !== externalStorage.fingerprint) {
    log("PENYIMPANAN", "Menyiapkan lokasi cadangan Cloudflare R2 untuk pertama kali atau tujuan baru...");
    await runOpenClawCli(runtime, ["storage", "init", "offsite"], env);
    atomicWrite(markerPath, JSON.stringify({
      fingerprint: externalStorage.fingerprint,
      initializedAt: new Date().toISOString()
    }, null, 2) + "\n", 0o600);
  } else {
    log("PENYIMPANAN", "Lokasi Cloudflare R2 sudah pernah disiapkan. Memeriksa penanda lokasi...");
  }

  log("PENYIMPANAN", "Menguji akses tulis, baca, dan hapus ke Cloudflare R2...");
  await runOpenClawCli(runtime, ["storage", "test", "offsite"], env);
  log("PENYIMPANAN", "Cloudflare R2 siap digunakan untuk cadangan terenkripsi.");
}

async function updateExternalBackupSchedule(runtime, externalStorage, env) {
  if (externalStorage && externalStorage.enabled) {
    const cfg = externalStorage.config;
    const args = [
      "backup", "enable",
      "--to", "offsite",
      "--every", cfg.backupInterval,
      "--keep-daily", String(cfg.keepDaily),
      "--keep-weekly", String(cfg.keepWeekly),
      "--keep-monthly", String(cfg.keepMonthly)
    ];
    try {
      let previous = {};
      try { previous = JSON.parse(fs.readFileSync(externalStorage.scheduleMarkerPath, "utf8")); } catch (_) {}
      await runOpenClawCli(runtime, args, env);

      const scheduleState = {
        enabled: true,
        interval: cfg.backupInterval,
        updatedAt: new Date().toISOString(),
        firstBackupAt: previous.firstBackupAt || null
      };
      atomicWrite(externalStorage.scheduleMarkerPath, JSON.stringify(scheduleState, null, 2) + "\n", 0o600);
      log("CADANGAN", "Jadwal cadangan eksternal aktif setiap " + cfg.backupInterval + ".");

      if (!scheduleState.firstBackupAt) {
        log("CADANGAN", "Membuat cadangan awal agar data tidak perlu menunggu jadwal berikutnya...");
        try {
          await runOpenClawCli(runtime, ["backup", "create", "--to", "offsite"], env);
          scheduleState.firstBackupAt = new Date().toISOString();
          atomicWrite(externalStorage.scheduleMarkerPath, JSON.stringify(scheduleState, null, 2) + "\n", 0o600);
          log("CADANGAN", "Cadangan awal berhasil dibuat dan dikirim ke Cloudflare R2.");
        } catch (backupError) {
          log("PERINGATAN", "Cadangan awal belum berhasil dibuat. Jadwal tetap aktif dan proses akan mencoba lagi pada Start berikutnya. Detail: " + backupError.message);
        }
      }
    } catch (error) {
      log("PERINGATAN", "Jadwal cadangan belum berhasil diperbarui. Gateway tetap berjalan; periksa koneksi R2 dan pesan sebelumnya di Console. Detail: " + error.message);
    }
    return;
  }

  if (externalStorage && fs.existsSync(externalStorage.scheduleMarkerPath)) {
    try {
      await runOpenClawCli(runtime, ["backup", "disable", "--offsite"], env);
      fs.rmSync(externalStorage.scheduleMarkerPath, { force: true });
      log("CADANGAN", "Jadwal cadangan eksternal telah dinonaktifkan. Arsip lama di R2 tidak dihapus.");
    } catch (error) {
      log("PERINGATAN", "Jadwal cadangan eksternal belum dapat dinonaktifkan. Detail: " + error.message);
    }
  }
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
    proxyReq.setTimeout(120000, () => proxyReq.destroy(new Error("waktu tunggu koneksi ke Gateway habis")));
    proxyReq.on("error", (error) => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
        res.end("Koneksi ke OpenClaw Gateway bermasalah: " + error.message);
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
  log("PEMERIKSAAN", "Node.js " + process.version + " | platform=" + process.platform + " | arch=" + process.arch);
  if (!supportedNode(process.version)) {
    fail("Versi Node " + process.version + " belum didukung. Gunakan Node.js 24.16.0+ pada jalur 24.x atau 26.1.0+ pada jalur 26.x.");
  }
  const control = readControlFile();
  const stateDir = resolvePath(control.stateDirectory, DEFAULTS.stateDirectory);
  canWrite(ROOT);
  canWrite(path.dirname(stateDir));
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(stateDir, 0o700); } catch (_) {}
  const externalStorage = loadExternalStorage(ROOT, stateDir);
  if (externalStorage.enabled) {
    log("PENYIMPANAN", "Cadangan eksternal Cloudflare R2 diaktifkan.");
  } else {
    log("PENYIMPANAN", "Penyimpanan di luar server tidak diatur. Data aktif tetap disimpan di server Pterodactyl.");
  }
  process.env.OPENCLAW_STATE_DIR = stateDir;
  process.env.OPENCLAW_CONFIG_PATH = path.join(stateDir, "openclaw.json");

  const git = findExecutable("git");
  const shell = process.env.SHELL || (process.platform === "win32" ? "cmd.exe" : "/bin/sh");
  log("PEMERIKSAAN", "npm=" + (findExecutable("npm") || "tidak ditemukan") + " | git=" + (git || "tidak tersedia (tidak dibutuhkan)") + " | shell=" + shell);
  log("PEMERIKSAAN", "Variabel GitHub: " + (resolveGitVariables().repository ? "alamat repositori terdeteksi" : "tidak terdeteksi; proses clone ditangani oleh Egg"));
  log("PEMERIKSAAN", "Lokasi data persisten: " + stateDir);
  log("PEMERIKSAAN", "Lokasi runtime sementara: " + runtimePath(control));

  const runtime = await ensureRuntime(control);
  log("PEMERIKSAAN", "OpenClaw " + runtime.installedVersion + " | npm " + runtime.npmVersion.major + "." + runtime.npmVersion.minor + "." + runtime.npmVersion.patch);

  const gatewayPort = await freeLocalPort();
  const gatewayConfig = saveGatewayConfig(stateDir, control, gatewayPort, externalStorage);
  const openclawEnv = gatewayEnv(runtime.runtime, stateDir, gatewayConfig.configPath, externalStorage);
  await prepareExternalStorage(runtime.runtime, externalStorage, openclawEnv);
  const binary = path.join(runtime.runtime, "node_modules", "openclaw", "openclaw.mjs");
  const child = spawn(process.execPath, [binary, "gateway", "--port", String(gatewayPort), "--bind", "loopback"], {
    cwd: ROOT,
    env: openclawEnv,
    stdio: "inherit"
  });

  let proxy = null;
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    log("BERHENTI", "Menghentikan proxy HTTPS dan Gateway...");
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
    log("GAGAL", "Gateway tidak dapat dijalankan: " + error.message);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    if (stopping) {
      log("BERHENTI", "Gateway berhasil dihentikan.");
      process.exit(0);
      return;
    }
    log("GAGAL", "Gateway berhenti (kode keluar=" + code + ", sinyal=" + signal + ").");
    process.exit(code === 0 ? 0 : (code || 1));
  });

  await waitForGateway(gatewayPort, child);
  log("GATEWAY", "Gateway aktif pada port lokal " + gatewayPort + ". Token tersimpan di direktori privat.");
  await updateExternalBackupSchedule(runtime.runtime, externalStorage, openclawEnv);

  const certFile = resolvePath(control.certificateFile, DEFAULTS.certificateFile);
  const keyFile = resolvePath(control.privateKeyFile, DEFAULTS.privateKeyFile);
  ensureSslPlaceholders(certFile, keyFile);
  try {
    const tlsInfo = validateTls(certFile, keyFile, control.domain);
    if (!tlsInfo.ready) {
      log("SERTIFIKAT", tlsInfo.reason);
      log("TINDAKAN", "Isi " + certFile + " dan " + keyFile + " dengan sertifikat yang sesuai untuk " + control.domain + ", lalu Stop dan Start ulang.");
      log("KEAMANAN", "Gateway hanya mendengarkan di loopback. Akses publik belum dibuka tanpa TLS.");
      return;
    }
    const allocation = detectAllocationPort();
    if (!allocation) {
      log("SERTIFIKAT", "Sertifikat valid, tetapi port alokasi tidak ditemukan.");
      log("ACTION", "Egg harus menyediakan SERVER_PORT atau alias port alokasi yang didukung. Aplikasi tidak akan menebak port.");
      return;
    }
    proxy = createHttpsProxy(gatewayPort, allocation.port, control, tlsInfo);
    await listen(proxy, allocation.port);
    log("HTTPS", "Proxy HTTPS aktif: " + control.publicUrl + " -> 127.0.0.1:" + gatewayPort + " -> allocation " + allocation.port + " (" + allocation.source + ").");
    log("HTTPS", "Koneksi HTTP dan WebSocket diteruskan. Header proxy ditulis ulang oleh aplikasi.");
    log("KEAMANAN", "Token Gateway tidak ditampilkan di Console. Buka file token melalui Pengelola Berkas jika diperlukan.");
  } catch (error) {
    log("SERTIFIKAT", "Pemeriksaan atau pemasangan HTTPS gagal: " + error.message);
    log("KEAMANAN", "Gateway tetap hanya tersedia di loopback. Perbaiki konfigurasi SSL, lalu jalankan ulang server.");
  }
}

if (require.main === module) {
  start().catch((error) => {
    log("GAGAL", error.message || String(error));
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
