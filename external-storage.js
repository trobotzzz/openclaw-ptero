"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const INPUT_FILE = "external-storage.json";
const PRIVATE_CONFIG_FILE = "external-storage-config.json";
const PRIVATE_SECRETS_FILE = "external-storage-secrets.json";
const INIT_MARKER_FILE = "external-storage-initialized.json";
const SCHEDULE_MARKER_FILE = "external-storage-schedule.json";

const TEMPLATE = {
  enabled: false,
  provider: "cloudflare-r2",
  accountId: "",
  bucket: "",
  prefix: "openclaw",
  jurisdiction: "",
  accessKeyId: "",
  secretAccessKey: "",
  encryptionPassphrase: "",
  backupInterval: "24h",
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 12
};

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(label + " tidak dapat dibaca sebagai JSON: " + error.message);
  }
}

function writePrivateJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + ".tmp-" + process.pid;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch (_) {}
}

function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validatePrefix(prefix) {
  if (!prefix) return "";
  if (prefix.startsWith("/") || prefix.endsWith("/")) {
    throw new Error("Prefix R2 tidak boleh diawali atau diakhiri garis miring.");
  }
  const segments = prefix.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || !/^[A-Za-z0-9._-]+$/.test(part))) {
    throw new Error("Prefix R2 hanya boleh berisi huruf, angka, titik, garis bawah, dan tanda hubung pada setiap bagian.");
  }
  return prefix;
}

function validateInterval(value) {
  const interval = cleanString(value || TEMPLATE.backupInterval);
  const match = interval.match(/^([1-9]\d*)(m|h|d)$/);
  if (!match) throw new Error("backupInterval harus menggunakan format seperti 24h, 12h, atau 7d.");
  const amount = Number(match[1]);
  const minutes = amount * (match[2] === "m" ? 1 : match[2] === "h" ? 60 : 1440);
  if (!Number.isSafeInteger(minutes) || minutes < 60 || minutes > 90 * 24 * 60) {
    throw new Error("Interval cadangan harus antara 1 jam dan 90 hari.");
  }
  return interval;
}

function validateRetention(value, fallback, field) {
  const number = value === undefined || value === null || value === "" ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 365) {
    throw new Error(field + " harus berupa bilangan bulat antara 1 dan 365.");
  }
  return number;
}

function normalizeExternalStorageConfig(input, savedConfig = {}, savedSecrets = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Isi external-storage.json harus berupa objek JSON.");
  }

  const source = { ...TEMPLATE, ...savedConfig, ...input };
  if (source.enabled !== true) {
    return { enabled: false, config: source, secrets: null };
  }
  if (source.provider !== "cloudflare-r2") {
    throw new Error("Penyedia cadangan yang didukung saat ini hanya cloudflare-r2.");
  }

  const accountId = cleanString(source.accountId).toLowerCase();
  const bucket = cleanString(source.bucket);
  const prefix = validatePrefix(cleanString(source.prefix));
  const jurisdiction = cleanString(source.jurisdiction).toLowerCase();
  const accessKeyId = cleanString(input.accessKeyId) || cleanString(savedSecrets.accessKeyId);
  const secretAccessKey = cleanString(input.secretAccessKey) || cleanString(savedSecrets.secretAccessKey);
  const encryptionPassphrase = cleanString(input.encryptionPassphrase) || cleanString(savedSecrets.encryptionPassphrase);

  if (!/^[a-f0-9]{32}$/i.test(accountId)) {
    throw new Error("accountId harus berupa Cloudflare Account ID yang terdiri dari 32 karakter heksadesimal.");
  }
  if (bucket.length < 3 || bucket.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/.test(bucket)) {
    throw new Error("Nama bucket R2 tidak valid. Gunakan 3–63 huruf kecil, angka, atau tanda hubung; tanda hubung tidak boleh di awal/akhir.");
  }
  if (jurisdiction && !["eu", "fedramp"].includes(jurisdiction)) {
    throw new Error('jurisdiction hanya boleh kosong, "eu", atau "fedramp".');
  }
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("Access Key ID dan Secret Access Key R2 wajib diisi.");
  }
  if (encryptionPassphrase.length < 16) {
    throw new Error("Kata sandi enkripsi wajib minimal 16 karakter. Simpan salinannya di tempat aman; tanpa kata sandi ini cadangan tidak dapat dipulihkan.");
  }

  const config = {
    enabled: true,
    provider: "cloudflare-r2",
    accountId,
    bucket,
    prefix,
    jurisdiction,
    backupInterval: validateInterval(source.backupInterval),
    keepDaily: validateRetention(source.keepDaily, TEMPLATE.keepDaily, "keepDaily"),
    keepWeekly: validateRetention(source.keepWeekly, TEMPLATE.keepWeekly, "keepWeekly"),
    keepMonthly: validateRetention(source.keepMonthly, TEMPLATE.keepMonthly, "keepMonthly")
  };

  return {
    enabled: true,
    config,
    secrets: { accessKeyId, secretAccessKey, encryptionPassphrase }
  };
}

function loadExternalStorage(rootDirectory, stateDirectory) {
  const inputPath = path.join(rootDirectory, INPUT_FILE);
  const privateDirectory = path.join(stateDirectory, "private");
  const privateConfigPath = path.join(privateDirectory, PRIVATE_CONFIG_FILE);
  const privateSecretsPath = path.join(privateDirectory, PRIVATE_SECRETS_FILE);

  if (!fs.existsSync(inputPath)) {
    fs.writeFileSync(inputPath, JSON.stringify(TEMPLATE, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  }

  const input = readJson(inputPath, INPUT_FILE);
  const savedConfig = readJson(privateConfigPath, "Konfigurasi penyimpanan eksternal") || {};
  const savedSecrets = readJson(privateSecretsPath, "Kredensial penyimpanan eksternal") || {};
  const normalized = normalizeExternalStorageConfig(input, savedConfig, savedSecrets);

  if (!normalized.enabled) {
    return {
      ...normalized,
      inputPath,
      privateDirectory,
      privateConfigPath,
      privateSecretsPath,
      initMarkerPath: path.join(privateDirectory, INIT_MARKER_FILE),
      scheduleMarkerPath: path.join(privateDirectory, SCHEDULE_MARKER_FILE)
    };
  }

  fs.mkdirSync(privateDirectory, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(privateDirectory, 0o700); } catch (_) {}
  writePrivateJson(privateConfigPath, normalized.config);
  writePrivateJson(privateSecretsPath, normalized.secrets);

  const sanitized = {
    ...input,
    enabled: true,
    provider: "cloudflare-r2",
    accountId: normalized.config.accountId,
    bucket: normalized.config.bucket,
    prefix: normalized.config.prefix,
    jurisdiction: normalized.config.jurisdiction,
    accessKeyId: "",
    secretAccessKey: "",
    encryptionPassphrase: "",
    backupInterval: normalized.config.backupInterval,
    keepDaily: normalized.config.keepDaily,
    keepWeekly: normalized.config.keepWeekly,
    keepMonthly: normalized.config.keepMonthly
  };

  if (input.accessKeyId || input.secretAccessKey || input.encryptionPassphrase) {
    fs.writeFileSync(inputPath + ".tmp-" + process.pid, JSON.stringify(sanitized, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(inputPath + ".tmp-" + process.pid, inputPath);
    try { fs.chmodSync(inputPath, 0o600); } catch (_) {}
  }

  const fingerprint = crypto.createHash("sha256")
    .update([normalized.config.accountId, normalized.config.bucket, normalized.config.prefix, normalized.config.jurisdiction].join("|"))
    .digest("hex");

  return {
    ...normalized,
    inputPath,
    privateDirectory,
    privateConfigPath,
    privateSecretsPath,
    initMarkerPath: path.join(privateDirectory, INIT_MARKER_FILE),
    scheduleMarkerPath: path.join(privateDirectory, SCHEDULE_MARKER_FILE),
    fingerprint
  };
}

module.exports = {
  TEMPLATE,
  normalizeExternalStorageConfig,
  loadExternalStorage,
  validatePrefix,
  validateInterval,
  validateRetention
};
