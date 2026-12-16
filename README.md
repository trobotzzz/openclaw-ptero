<div align="center">
  <img src="assets/banner.svg" alt="OpenClaw on Pterodactyl" width="100%">

  <p>
    <a href="https://github.com/trobotzzz/openclaw-ptero"><img src="https://img.shields.io/badge/Pterodactyl-Client%20Deployment-5865F2?style=for-the-badge" alt="Pterodactyl"></a>
    <a href="https://github.com/openclaw/openclaw"><img src="https://img.shields.io/badge/OpenClaw-Official%20Runtime-111827?style=for-the-badge" alt="OpenClaw"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24.16%2B%20%7C%2026.1%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js"></a>
  </p>

  <h3>Universal-style OpenClaw bootstrap for Pterodactyl</h3>
  <p>Git-based deployment · Automatic runtime install · Persistent state · Internal HTTPS reverse proxy</p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#egg-compatibility">Egg Compatibility</a> ·
    <a href="#https-and-domain">HTTPS & Domain</a> ·
    <a href="#persistent-data">Persistent Data</a> ·
    <a href="#troubleshooting">Troubleshooting</a>
  </p>
</div>

---

## Overview

This repository is a deployment wrapper for the official OpenClaw npm release. It is designed for Pterodactyl Node.js servers where a user may only have Client-level access.

The root `package.json` is intentionally a **small compatibility manifest** for Egg checks. It is not the OpenClaw package manifest. The launcher installs the official, prebuilt OpenClaw package into a separate temporary runtime directory and keeps user state in a persistent directory.

### What the first Start does

1. Pterodactyl clones this repository using the Git variables supported by the Egg. For Eggs that cannot clone before startup, a provider can install the optional [Universal Startup Loader](admin/README.md) once.
2. The Egg can inspect the already-present root `package.json`.
3. `index.js` checks the Node.js/npm runtime and container write permissions.
4. It creates `openclaw-ptero.json` and the empty SSL placeholders if they are missing.
5. It installs the pinned OpenClaw npm release into `/tmp/openclaw-ptero-runtime` (or a configured fallback).
6. It creates/updates the Gateway configuration and a private token file in `.openclaw-data`.
7. It starts the Gateway on loopback. If valid SSL files are present, it also starts the HTTPS/WebSocket reverse proxy on the Pterodactyl allocation port.

If SSL files are still empty, the Gateway stays loopback-only. Fill in the certificate and key in File Manager, then Stop and Start the server again. The deployment never exposes an unauthenticated plain-HTTP Gateway.

## Quick Start

### Requirements

- A Pterodactyl Node.js Egg that clones the Git repository before executing its startup process.
- Node.js **24.16.0 or newer on 24.x**, or **26.1.0 or newer on 26.x**. Security-patched versions such as 24.22.1+ or 26.12.1+ are strongly recommended.
- npm available on `PATH`.
- A Pterodactyl allocation exposed to the container as `SERVER_PORT` or an explicit allocation alias (`P_SERVER_PORT`, `SERVER_PORT_1`, `ALLOCATED_PORT`, `PTERODACTYL_SERVER_PORT`). Generic `PORT` is deliberately not trusted because it may be an application default rather than an allocated port.
- Enough RAM and disk for OpenClaw and its npm dependencies.

Node.js 22, 23, 25, and unverified future major versions are **not** accepted by this pinned compatibility policy. The launcher allows only the documented Node 24.16+ and 26.1+ lines and stops before installation otherwise.

### Git variables

Set the Git variables provided by your Egg:

| Variable | Value |
|---|---|
| Git Repo Address | `https://github.com/trobotzzz/openclaw-ptero` |
| Install Branch | `main` |
| Git Username | Leave empty for this public repository |
| Git Access Token | Leave empty for this public repository |

For a private deployment-wrapper repository, use the username/token fields supported by the Egg. Do not put a GitHub token in this repository, in `openclaw-ptero.json`, or in a public issue.

The launcher recognizes common environment aliases (`GIT_REPO_ADDRESS` / `GIT_ADDRESS`, `INSTALL_BRANCH` / `BRANCH`, `GIT_USERNAME` / `USERNAME`, and `GIT_ACCESS_TOKEN` / `ACCESS_TOKEN`) for diagnostics. The actual clone/authentication step is performed by the Egg before the launcher starts. This repository never prints or persists the token, but it cannot guarantee how a third-party Egg handles its own Git credentials; for a private repository, use a read-only token and verify the Egg does not leave credentials in a remote URL or logs.

### Command variables

If your Egg exposes the deployment commands described by this project:

| Variable | Value |
|---|---|
| Command Run | `npm install --ignore-scripts --no-audit --no-fund` |
| Command Start Bot | `npm start` |

The root manifest contains `start: node index.js`. It does not install OpenClaw as a root dependency; the bootstrap controls the separate runtime installation.

`node index.js` is also a valid direct entrypoint for Eggs that use `MAIN_FILE` or a Node entrypoint, provided the Egg runs it after the repository has been cloned.

### Start the server

1. Save the Git variables and command values.
2. Open Console and press **Start**.
3. Watch the stage logs: `PREFLIGHT`, `INSTALL`, `CONFIG`, `GATEWAY`, and `SSL`.
4. On the first run, open File Manager and locate `ssl/origin-cert.pem` and `ssl/origin-key.pem`. Both are created as empty placeholders if missing.
5. Paste the complete PEM certificate chain into `origin-cert.pem` and the matching private key into `origin-key.pem`.
6. Confirm `domain` and `publicUrl` in `openclaw-ptero.json`, then Stop and Start again.

The private key is ignored by Git and is never printed to the console.

## Architecture

```text
Pterodactyl Client
       |
       | Git variables (Egg clones this wrapper first)
       v
/home/container/
  package.json                 compatibility manifest
  index.js                     bootstrap + process supervisor
  openclaw-ptero.json           editable domain/runtime settings
  ssl/
    origin-cert.pem             local PEM certificate (ignored by Git)
    origin-key.pem              local PEM private key (ignored by Git)
  .openclaw-data/                persistent OpenClaw state
       |
       +-- openclaw.json         Gateway configuration
       +-- gateway-token.txt     private Gateway token
       +-- credentials/
       +-- agents/
       +-- workspace/
       +-- sessions/
       |
       v
/tmp/openclaw-ptero-runtime/
  node_modules/openclaw/        official prebuilt npm distribution
       |
       v
OpenClaw Gateway (127.0.0.1:ephemeral)
       ^
       | HTTP + WebSocket proxy
       |
HTTPS listener (0.0.0.0:SERVER_PORT)
       ^
       |
Provider's domain/port forwarding rules
       ^
       |
https://router.zesya.my.id
```

The runtime directory is disposable and is rebuilt when missing. The `.openclaw-data` directory is not removed during reinstall or runtime rebuild.

## HTTPS and Domain

The launcher uses Node.js built-in HTTPS/HTTP/WebSocket proxying. It does not require Nginx, Git, curl, wget, unzip, a tunnel, or a Cloudflare API.

### Editable settings

`openclaw-ptero.json`:

```json
{
  "openclawVersion": "2026.12.13",
  "domain": "router.zesya.my.id",
  "publicUrl": "https://router.zesya.my.id",
  "runtimeDirectory": "auto",
  "stateDirectory": ".openclaw-data",
  "certificateFile": "ssl/origin-cert.pem",
  "privateKeyFile": "ssl/origin-key.pem"
}
```

- Change `domain` and `publicUrl` together if the domain changes.
- Keep `publicUrl` as an HTTPS origin only: no path, query, username, or password.
- Change `openclawVersion` to intentionally install another published version. The version in this repository is pinned for reproducibility.
- `runtimeDirectory: "auto"` uses the operating system temporary directory. A missing runtime is downloaded/installed again; persistent state is not affected.

### Certificate validation

On every Start with non-empty SSL files, the launcher validates:

- PEM certificate and private-key structure.
- Public-key match between the certificate and private key.
- Certificate hostname/SAN against `domain`.
- Certificate validity dates.
- TLS context creation before binding the public port.

Use a publicly trusted certificate for the domain if browsers must trust the HTTPS connection directly. A private/self-signed certificate can cause browser warnings. The certificate file should include the leaf certificate and any required intermediate certificates.

### Provider port rules

Configure your DNS and provider's domain/port forwarding feature manually so that HTTPS traffic for `router.zesya.my.id` reaches the server's Pterodactyl allocation port. The internal HTTPS listener binds only to a port supplied by the Egg; it does not guess a public port. The provider rule must preserve/pass through the TLS connection to the container listener. If the provider terminates HTTPS itself and forwards plain HTTP, this in-container TLS design must be changed to match that provider's mode.

No Cloudflare Tunnel is created or required. No provider API or Cloudflare API is called by the launcher.

### OpenClaw proxy settings

The Gateway listens on loopback. The HTTPS proxy forwards ordinary HTTP requests and WebSocket upgrades, rewrites `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, and `X-Forwarded-Port`, and closes cleanly on Stop. OpenClaw is configured with the public origin and the local proxy address as a trusted proxy.

The Gateway still uses token authentication. The proxy does not disable or bypass OpenClaw authentication.

## Persistent Data

OpenClaw uses `OPENCLAW_STATE_DIR` and `OPENCLAW_CONFIG_PATH`. This deployment sets them to:

- `.openclaw-data/`
- `.openclaw-data/openclaw.json`

OpenClaw stores local configuration, credentials, session databases/transcripts, agent data, skills, plugins, and its default workspace under its state/agent/workspace roots. The precise paths can vary with configured agents and plugins.

The Gateway token is stored in `.openclaw-data/gateway-token.txt` with restrictive file permissions. Read it from File Manager when the Control UI asks for it. It is not printed in Console.

**Important storage boundary:** `.openclaw-data` is persistent inside the Pterodactyl server allocation. This repository does **not** yet mount or synchronize it to a separate 15–20 GB external storage provider. GitHub is used for deployment source only; it must never be used as a live database or a place to commit OpenClaw credentials and sessions. External backup/mount integration is a separate stage and needs a selected provider and its authentication details.

## Telegram and WhatsApp

After the Gateway is reachable, use the official OpenClaw Control UI and documentation to configure your model/provider and messaging channels:

- [OpenClaw getting started](https://docs.openclaw.ai/start/getting-started)
- [Telegram channel](https://docs.openclaw.ai/channels/telegram)
- [WhatsApp channel](https://docs.openclaw.ai/channels/whatsapp)
- [Gateway configuration](https://docs.openclaw.ai/gateway/configuration)

Channel tokens, QR pairing state, provider credentials, and session material belong in the private state directory. Never place them in the Git repository.

## Egg Compatibility

A client-side repository cannot rewrite a provider's immutable Startup Command or execute before a provider-side preflight that happens before the repository is cloned. Compatibility is therefore divided into three groups.

### A. Works with Client access when the Egg already supports it

- The Egg clones the Git repository before running startup.
- The root compatibility `package.json` is visible before any `npm start` check.
- The Egg runs `npm start` or `node index.js` after clone.
- The container provides a supported Node.js runtime and npm.
- The allocation port is exposed to the process.

### B. Requires one-time Egg/Startup Loader setup by the hosting administrator

- The Egg's fixed `MAIN_FILE` points somewhere other than `index.js`.
- The Egg requires a bootstrap command before `npm start` or `node index.js`.
- The Egg clones the repository only after its package preflight.
- The Egg does not expose the allocation port under a recognized environment variable.

The administrator can make one shared Startup Loader execute `node /home/container/index.js` after the Git checkout, or adjust the Egg's startup template once. After that provider-side change, ordinary clients do not need Admin Panel access.

The optional provider loader is installed once by the hosting administrator. A Client account cannot install it into a shared container image or replace an immutable Startup Command. See [admin/README.md](admin/README.md) for the provider setup.

### C. Technically impossible from a Client-only repository

- Startup/preflight fails before the Git repository or bootstrap entrypoint exists.
- The provider does not permit any executable entrypoint to run.
- The container is read-only or the process cannot write its own runtime/state directories.
- The image does not provide a compatible Node.js runtime.
- npm is unavailable and the provider does not expose an alternative package installer.
- The provider does not route an external TCP port to the allocation.

No repository can bypass a process that never starts. These are Egg/container/provider constraints, not application-level bugs.

## Diagnostics and Tests

Run the local compatibility tests with:

```bash
npm test
node --check index.js
```

The built-in tests cover Node version policy, Git variable aliases, allocation-port detection, and npm lifecycle-script flag selection.

The following are integration scenarios that still require actual provider Eggs and cannot honestly be marked passed from a GitHub-only environment:

| Scenario | Status |
|---|---|
| Node compatibility and environment helper unit tests | Automated by `npm test` |
| Syntax validation | Automated by CI |
| Egg clones repository before package preflight | Requires provider Egg |
| Egg without Git | Supported through the one-time administrator Startup Loader (GitHub Archive fallback); otherwise requires Egg Git integration |
| `npm start`, `node index.js`, `MAIN_FILE` variants | Requires provider Egg |
| Public/private wrapper repository clone | Requires provider Git integration and a real credential |
| Start/restart/stop and `/tmp` loss | Requires Pterodactyl runtime |
| Real TLS cert/key and allocation port | Requires domain, certificate, and allocation |
| Telegram/WhatsApp pairing | Requires user channel credentials and live Gateway |
| External 15–20 GB storage | Not implemented yet |

The test table deliberately separates unit coverage from provider integration. Do not interpret an unrun scenario as passed.

## Troubleshooting

**`Node version ... not supported`**  
Select a Pterodactyl Egg image with Node 24.16+ (24.x) or Node 26.1+ (26.x). Node 22 is insufficient for this OpenClaw release.

**`npm not found`**  
The Egg image must provide npm on `PATH`. Client-level code cannot install a package manager if the image has no executable runtime.

**`Gateway does not open loopback port`**  
Check the preceding OpenClaw log lines, available memory, disk space, and native/optional dependency output.

**`placeholder SSL is still empty`**  
Fill both PEM files with the matching certificate and private key, then Stop and Start again.

**`Certificate and private key do not match`**  
The certificate and private key were generated as a pair; replace them with the correct matching pair.

**`Certificate does not cover domain`**  
The certificate SAN must include the configured `domain`.

**`Allocation port not found`**  
The Egg must expose the allocated public port as `SERVER_PORT` or a supported alias. The launcher intentionally refuses to guess.

**`502 upstream error`**  
The local Gateway may have stopped or may not have finished starting. Review the Gateway logs in Console.

## Official References

- [OpenClaw source repository](https://github.com/openclaw/openclaw)
- [OpenClaw installation requirements](https://docs.openclaw.ai/install)
- [Gateway network exposure and authentication](https://docs.openclaw.ai/gateway/security/network-exposure)
- [Gateway configuration](https://docs.openclaw.ai/gateway/config-gateway)
- [Environment variables and state paths](https://docs.openclaw.ai/help/environment)
- [OpenClaw backup scope](https://docs.openclaw.ai/cli/backup)

---

<div align="center">
  <sub>Community deployment wrapper. OpenClaw is a separate upstream project with its own license and trademarks.</sub>
</div>
