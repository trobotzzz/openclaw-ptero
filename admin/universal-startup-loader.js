#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const zlib = require("node:zlib");
const { spawn } = require("node:child_process");

const ROOT = process.env.SERVER_DIR || process.cwd();
const DEFAULT_REPOSITORY = "https://github.com/trobotzzz/openclaw-ptero";
const MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024;
const MAX_TAR_BYTES = 512 * 1024 * 1024;

function log(stage, message) {
  process.stdout.write("[Pterodactyl Startup Loader][" + stage + "] " + message + "\n");
}

function envValue(env, keys) {
  for (const key of keys) {
    const value = env[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function gitEnvironment(env = process.env) {
  return {
    repository: envValue(env, ["GIT_REPO_ADDRESS", "GIT_ADDRESS"]) || DEFAULT_REPOSITORY,
    branch: envValue(env, ["INSTALL_BRANCH", "BRANCH"]),
    username: envValue(env, ["GIT_USERNAME", "USERNAME"]),
    token: envValue(env, ["GIT_ACCESS_TOKEN", "ACCESS_TOKEN"])
  };
}

function findExecutable(name) {
  const searchPath = process.env.PATH || "";
  const suffixes = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const directory of searchPath.split(path.delimiter)) {
    if (!directory) continue;
    for (const suffix of suffixes) {
      const candidate = path.join(directory, name + suffix);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch (_) {}
    }
  }
  return null;
}

function parseGithubRepository(input) {
  let url;
  const value = String(input || "").trim();
  if (/^git@github\.com:/i.test(value)) {
    const match = value.match(/^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?$/i);
    if (!match) throw new Error("Format alamat repository GitHub tidak valid.");
    return match[1].replace(/\.git$/i, "");
  }
  try {
    url = new URL(value);
  } catch (_) {
    throw new Error("Git Repo Address harus berupa alamat URL repository GitHub.");
  }
  if (url.hostname.toLowerCase() !== "github.com" || url.username || url.password || url.search || url.hash) {
    throw new Error("Loader hanya menerima URL repository GitHub tanpa username/password/token di URL.");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 2) throw new Error("URL harus berbentuk https://github.com/owner/repository.");
  parts[1] = parts[1].replace(/\.git$/i, "");
  if (!/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1])) {
    throw new Error("Nama pemilik atau repository GitHub tidak valid.");
  }
  return parts.join("/");
}

function safeArchivePath(input) {
  const value = String(input || "").replace(/\\/g, "/");
  if (!value || value.includes("\0") || value.startsWith("/") || /^[A-Za-z]:/.test(value)) return null;
  const normalized = path.posix.normalize(value);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) return null;
  if (normalized.split("/").some((part) => part === ".." || part === "")) return null;
  return normalized;
}

function fieldString(buffer, start, length) {
  return buffer.subarray(start, start + length).toString("utf8").replace(/\0.*$/, "").trim();
}

function parseOctal(buffer, start, length) {
  const value = fieldString(buffer, start, length);
  if (!value) return 0;
  const parsed = Number.parseInt(value, 8);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Header arsip TAR berisi ukuran atau mode yang tidak valid.");
  return parsed;
}

function safeTarget(root, relative) {
  const target = path.resolve(root, ...relative.split("/"));
  const prefix = path.resolve(root) + path.sep;
  if (!target.startsWith(prefix)) throw new Error("Lokasi file dalam arsip TAR keluar dari direktori penyiapan sementara.");
  return target;
}

function extractTarGz(archive, destination) {
  const tar = zlib.gunzipSync(archive, { maxOutputLength: MAX_TAR_BYTES });
  fs.mkdirSync(destination, { recursive: true });
  let offset = 0;
  let longName = "";
  let paxPath = "";
  let entries = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = fieldString(header, 0, 100);
    const prefix = fieldString(header, 345, 155);
    const headerPath = prefix ? prefix + "/" + name : name;
    const type = String.fromCharCode(header[156] || 48);
    const size = parseOctal(header, 124, 12);
    const mode = parseOctal(header, 100, 8) & 0o777;
    offset += 512;
    if (offset + size > tar.length) throw new Error("Arsip TAR terpotong atau ukurannya tidak valid.");
    const data = tar.subarray(offset, offset + size);

    if (type === "x" || type === "g") {
      const pax = data.toString("utf8");
      const match = pax.match(/(?:^|\n)\d+ path=([^\n]+)/);
      if (match) paxPath = match[1];
    } else if (type === "L") {
      longName = data.toString("utf8").replace(/\0.*$/, "");
    } else {
      let entryPath = paxPath || longName || headerPath;
      paxPath = "";
      longName = "";
      if (entryPath.startsWith("/") || /^[A-Za-z]:/.test(entryPath) || entryPath.includes("\0")) {
        throw new Error("Arsip ditolak: jalur absolut tidak diizinkan.");
      }
      const parts = entryPath.split("/");
      if (parts.length > 1) entryPath = parts.slice(1).join("/");
      // GitHub tarballs wrap files in one generated top-level directory; skip that directory record.
      if (entryPath) {
        const relative = safeArchivePath(entryPath);
        if (!relative) throw new Error("Arsip ditolak: jalur file tidak aman.");
        const target = safeTarget(destination, relative);
        if (type === "5") {
          fs.mkdirSync(target, { recursive: true, mode: 0o700 });
        } else if (type === "0" || type === "\0" || type === "7") {
          fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
          fs.writeFileSync(target, data, { mode: mode || 0o600 });
          entries += 1;
          if (entries > 25000) throw new Error("Arsip berisi terlalu banyak file. Batasnya 25.000 file.");
        }
        // Symlink, hardlink, device, and other special TAR entries are intentionally skipped.
      }
    }
    offset += Math.ceil(size / 512) * 512;
  }
  if (!entries) throw new Error("Arsip tidak berisi file biasa yang dapat diekstrak.");
  return entries;
}

function preserveLocalFile(relative, target) {
  if (relative === "openclaw-ptero.json" || relative === "external-storage.json") return fs.existsSync(target);
  if (relative === ".pterodactyl-source.json") return false;
  if (relative === "ssl/origin-cert.pem" || relative === "ssl/origin-key.pem") return fs.existsSync(target);
  if (relative.startsWith(".openclaw-data/") || relative === ".openclaw-data") return true;
  if (relative.startsWith(".openclaw-runtime/") || relative === ".openclaw-runtime") return true;
  return false;
}

function deployExtractedTree(source, destination) {
  const backupRoot = path.join(os.tmpdir(), "openclaw-loader-backup-" + process.pid);
  const touched = [];
  const created = [];
  fs.rmSync(backupRoot, { recursive: true, force: true });
  fs.mkdirSync(backupRoot, { recursive: true });
  function walk(from, relative) {
    const entries = fs.readdirSync(from, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relative ? relative + "/" + entry.name : entry.name;
      if (rel === ".git" || rel.startsWith(".git/") || rel === "node_modules" || rel.startsWith("node_modules/")) continue;
      const src = path.join(from, entry.name);
      const dest = path.join(destination, ...rel.split("/"));
      if (entry.isDirectory()) {
        if (rel === ".openclaw-data" || rel === ".openclaw-runtime") continue;
        fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
        walk(src, rel);
      } else if (entry.isFile()) {
        if (preserveLocalFile(rel, dest)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
        if (fs.existsSync(dest)) {
          const backup = path.join(backupRoot, ...rel.split("/"));
          fs.mkdirSync(path.dirname(backup), { recursive: true });
          fs.copyFileSync(dest, backup);
          touched.push({ dest, backup });
        } else {
          created.push(dest);
        }
        const temp = dest + ".loader-tmp-" + process.pid;
        fs.copyFileSync(src, temp);
        fs.renameSync(temp, dest);
      }
    }
  }
  try {
    walk(source, "");
    if (!fs.existsSync(path.join(destination, "package.json")) || !fs.existsSync(path.join(destination, "index.js"))) {
      throw new Error("Repository tidak memiliki package.json dan index.js di direktori utama.");
    }
  } catch (error) {
    for (const file of created.reverse()) fs.rmSync(file, { force: true });
    for (const item of touched.reverse()) {
      fs.mkdirSync(path.dirname(item.dest), { recursive: true });
      fs.copyFileSync(item.backup, item.dest);
    }
    throw error;
  } finally {
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
}

async function githubFetch(url, token, expect = "json") {
  const headers = {
    "User-Agent": "openclaw-pterodactyl-startup-loader",
    "Accept": expect === "json" ? "application/vnd.github+json" : "application/vnd.github+json"
  };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(url, {
    method: "GET",
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(45000)
  });
  if (!response.ok) {
    const error = new Error("GitHub request gagal (HTTP " + response.status + "). Periksa repository, branch, koneksi, atau token.");
    error.httpStatus = response.status;
    throw error;
  }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_DOWNLOAD_BYTES) throw new Error("Arsip repository melebihi batas 128 MiB.");
  if (expect === "json") return response.json();
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error("Arsip repository melebihi batas 128 MiB.");
  return bytes;
}

async function resolveSource(git) {
  const fullName = parseGithubRepository(git.repository);
  const headers = {
    "User-Agent": "openclaw-pterodactyl-startup-loader",
    "Accept": "application/vnd.github+json"
  };
  if (git.token) headers.Authorization = "Bearer " + git.token;
  const repository = await githubFetch("https://api.github.com/repos/" + fullName, git.token, "json");
  const branch = git.branch || repository.default_branch;
  if (!branch) throw new Error("GitHub tidak memberikan cabang bawaan. Isi Install Branch secara manual.");
  const commit = await githubFetch("https://api.github.com/repos/" + fullName + "/commits/" + encodeURIComponent(branch), git.token, "json");
  if (!commit.sha) throw new Error("GitHub tidak memberikan ID commit untuk cabang " + branch + ".");
  return { fullName, branch, sha: commit.sha };
}

async function runGitClone(git, source, destination) {
  const gitPath = findExecutable("git");
  if (!gitPath) throw new Error("Git tidak ditemukan. Loader akan menggunakan arsip GitHub.");
  const askpassShell = findExecutable("sh");
  if (git.token && !askpassShell) throw new Error("Token repository privat memerlukan shell untuk Git askpass. Gunakan arsip GitHub melalui API.");
  const args = ["clone", "--depth=1", "--no-tags", "--single-branch", "--branch", source.branch, "--", "https://github.com/" + source.fullName + ".git", destination];
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
  let askpassPath = "";
  if (git.token) {
    askpassPath = path.join(os.tmpdir(), "openclaw-git-askpass-" + process.pid + ".sh");
    fs.writeFileSync(askpassPath, "#!/bin/sh\ncase \"$1\" in\n  *sername*) printf '%s\\n' \"$PTERODACTYL_GITHUB_USERNAME\" ;;\n  *) printf '%s\\n' \"$PTERODACTYL_GITHUB_TOKEN\" ;;\nesac\n", { mode: 0o700, flag: "wx" });
    env.GIT_ASKPASS = askpassPath;
    env.GIT_ASKPASS_REQUIRE = "force";
    env.PTERODACTYL_GITHUB_USERNAME = git.username || "x-access-token";
    env.PTERODACTYL_GITHUB_TOKEN = git.token;
  }
  try {
    log("SUMBER", "Git tersedia. Memulai clone dangkal dari " + source.fullName + "@" + source.branch + " (token tidak dimasukkan ke URL atau argumen perintah).");
    await new Promise((resolve, reject) => {
      const child = spawn(gitPath, args, {
        cwd: os.tmpdir(),
        env,
        stdio: "inherit",
        windowsHide: true
      });
      const timeout = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new Error("Git clone melewati batas 120 detik."));
      }, 120000);
      child.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once("exit", (exitCode, signal) => {
        clearTimeout(timeout);
        if (exitCode === 0) resolve();
        else reject(new Error("Git clone gagal (exit=" + exitCode + ", signal=" + signal + ")."));
      });
    });
    return true;
  } finally {
    if (askpassPath) fs.rmSync(askpassPath, { force: true });
    // The token exists only in the child process environment; never write it to Git config or remote URLs.
    delete env.PTERODACTYL_GITHUB_TOKEN;
    delete env.PTERODACTYL_GITHUB_USERNAME;
  }
}

async function updateRepository(git, source) {
  const markerPath = path.join(ROOT, ".pterodactyl-source.json");
  let marker = null;
  try { marker = JSON.parse(fs.readFileSync(markerPath, "utf8")); } catch (_) {}
  const hasEntrypoint = fs.existsSync(path.join(ROOT, "index.js")) && fs.existsSync(path.join(ROOT, "package.json"));
  if (hasEntrypoint && marker && marker.repository === source.fullName && marker.branch === source.branch && marker.commit === source.sha) {
    log("SUMBER", "Kode wrapper sudah berada pada commit " + source.sha.slice(0, 12) + ". Pengunduhan dilewati.");
    return;
  }

  const staging = path.join(os.tmpdir(), "openclaw-source-stage-" + process.pid);
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  let sourceRoot = staging;
  let method = "git";
  try {
    try {
      await runGitClone(git, source, staging);
    } catch (gitError) {
      log("PERINGATAN", "Clone Git tidak berhasil. Beralih ke arsip GitHub: " + gitError.message);
      fs.rmSync(staging, { recursive: true, force: true });
      fs.mkdirSync(staging, { recursive: true });
      method = "archive";
      const archiveUrl = "https://api.github.com/repos/" + source.fullName + "/tarball/" + encodeURIComponent(source.sha);
      const archive = await githubFetch(archiveUrl, git.token, "buffer");
      const count = extractTarGz(archive, staging);
      log("SUMBER", "Arsip GitHub berhasil diekstrak (" + count + " file).");
    }

    const roots = fs.readdirSync(staging, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== ".git");
    if (roots.length === 1 && !fs.existsSync(path.join(staging, "index.js"))) sourceRoot = path.join(staging, roots[0].name);
    if (!fs.existsSync(path.join(sourceRoot, "index.js")) || !fs.existsSync(path.join(sourceRoot, "package.json"))) {
      throw new Error("Repository tidak memiliki index.js dan package.json di root. Checkout dibatalkan.");
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(sourceRoot, "package.json"), "utf8"));
    if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("package.json utama dalam repository tidak valid.");
    deployExtractedTree(sourceRoot, ROOT);
    const nextMarker = {
      repository: source.fullName,
      branch: source.branch,
      commit: source.sha,
      method,
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(markerPath, JSON.stringify(nextMarker, null, 2) + "\n", { mode: 0o600 });
    log("SUMBER", "Kode berhasil dipasang menggunakan " + method + " (commit " + source.sha.slice(0, 12) + ").");
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function launchApplication() {
  const entry = path.join(ROOT, "index.js");
  if (!fs.existsSync(entry)) throw new Error("index.js tidak ditemukan. Loader belum dapat memasang kode wrapper.");
  log("MULAI", "Menjalankan OpenClaw melalui " + entry + ".");
  const child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit"
  });
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      stopping = true;
      if (child.exitCode === null) child.kill(signal);
    });
  }
  child.on("error", (error) => {
    log("GAGAL", "Launcher tidak dapat dijalankan: " + error.message);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (stopping) process.exit(0);
    if (signal) log("GAGAL", "Launcher berhenti karena sinyal " + signal + ".");
    process.exit(code === 0 ? 0 : (code || 1));
  });
}

async function main() {
  if (!globalThis.fetch) throw new Error("Node.js ini tidak menyediakan fitur fetch bawaan. Gunakan Node.js 22 atau lebih baru untuk menjalankan Loader Awal.");
  const git = gitEnvironment();
  const source = await resolveSource(git);
  try {
    await updateRepository(git, source);
  } catch (error) {
    const hasLocalSource = fs.existsSync(path.join(ROOT, "index.js")) && fs.existsSync(path.join(ROOT, "package.json"));
    if (!hasLocalSource || (error.httpStatus && error.httpStatus < 500)) throw error;
    log("PERINGATAN", "GitHub sementara tidak dapat dijangkau. Kode lokal yang sudah tersedia akan digunakan. Keterangan: " + error.message);
  }
  launchApplication();
}

if (require.main === module) {
  main().catch((error) => {
    log("GAGAL", error.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  parseGithubRepository,
  safeArchivePath,
  extractTarGz,
  gitEnvironment
};
