const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {
  normalizeExternalStorageConfig,
  loadExternalStorage
} = require("../external-storage.js");

const valid = {
  enabled: true,
  provider: "cloudflare-r2",
  accountId: "0123456789abcdef0123456789abcdef",
  bucket: "openclaw-backup",
  prefix: "cadangan/server-01",
  jurisdiction: "",
  accessKeyId: "r2-access-key-id",
  secretAccessKey: "r2-secret-access-key",
  encryptionPassphrase: "kata-sandi-enkripsi-yang-panjang",
  backupInterval: "24h",
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 12
};

test("konfigurasi penyimpanan kosong tetap memakai disk panel", () => {
  const result = normalizeExternalStorageConfig({ enabled: false });
  assert.equal(result.enabled, false);
  assert.equal(result.secrets, null);
});

test("konfigurasi R2 yang lengkap diterima dan rahasia dipisahkan", () => {
  const result = normalizeExternalStorageConfig(valid);
  assert.equal(result.enabled, true);
  assert.equal(result.config.provider, "cloudflare-r2");
  assert.equal(result.config.bucket, "openclaw-backup");
  assert.equal(result.secrets.accessKeyId, "r2-access-key-id");
});

test("konfigurasi R2 yang belum lengkap ditolak", () => {
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    secretAccessKey: ""
  }), /Secret Access Key/);
});

test("Account ID dan bucket R2 harus valid", () => {
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    accountId: "bukan-account-id"
  }), /Account ID/);
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    bucket: "Nama Bucket"
  }), /bucket R2 tidak valid/);
});

test("prefix menolak jalur traversal dan segmen kosong", () => {
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    prefix: "../rahasia"
  }), /Prefix R2/);
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    prefix: "cadangan//server"
  }), /Prefix R2/);
});

test("interval cadangan dan retensi diperiksa", () => {
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    backupInterval: "5m"
  }), /antara 1 jam/);
  assert.throws(() => normalizeExternalStorageConfig({
    ...valid,
    keepDaily: 0
  }), /keepDaily/);
});

test("rahasia dipindahkan ke file privat lalu dapat digunakan ulang", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openclaw-r2-test-"));
  const state = path.join(root, ".openclaw-data");
  try {
    fs.writeFileSync(path.join(root, "external-storage.json"), JSON.stringify(valid, null, 2));
    const first = loadExternalStorage(root, state);
    assert.equal(first.enabled, true);
    assert.equal(first.secrets.secretAccessKey, "r2-secret-access-key");

    const visible = JSON.parse(fs.readFileSync(path.join(root, "external-storage.json"), "utf8"));
    assert.equal(visible.accessKeyId, "");
    assert.equal(visible.secretAccessKey, "");
    assert.equal(visible.encryptionPassphrase, "");

    const saved = JSON.parse(fs.readFileSync(first.privateSecretsPath, "utf8"));
    assert.equal(saved.secretAccessKey, "r2-secret-access-key");
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(first.privateSecretsPath).mode & 0o777, 0o600);
    }

    const second = loadExternalStorage(root, state);
    assert.equal(second.enabled, true);
    assert.equal(second.secrets.encryptionPassphrase, valid.encryptionPassphrase);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("penyimpanan yang pernah dikonfigurasi dapat dinonaktifkan dari file utama", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openclaw-r2-disable-"));
  const state = path.join(root, ".openclaw-data");
  try {
    fs.writeFileSync(path.join(root, "external-storage.json"), JSON.stringify(valid, null, 2));
    loadExternalStorage(root, state);
    fs.writeFileSync(path.join(root, "external-storage.json"), JSON.stringify({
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
    }, null, 2));
    const disabled = loadExternalStorage(root, state);
    assert.equal(disabled.enabled, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
