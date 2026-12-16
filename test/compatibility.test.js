const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseVersion,
  supportedNode,
  resolveGitVariables,
  detectAllocationPort,
  npmSupportsAllowScripts
} = require("../index.js");

test("OpenClaw runtime accepts only supported Node release lines", () => {
  for (const version of ["v24.16.0", "v24.22.1", "v26.1.0", "v26.12.1", "v27.0.0"]) {
    assert.equal(supportedNode(version), true, version);
  }
  for (const version of ["v18.20.8", "v20.19.0", "v21.7.3", "v22.16.0", "v23.0.0", "v24.15.9", "v25.0.0", "unknown"]) {
    assert.equal(supportedNode(version), false, version);
  }
});

test("version parser handles the v prefix", () => {
  assert.deepEqual(parseVersion("v24.22.1"), { major: 24, minor: 22, patch: 1 });
  assert.equal(parseVersion("not-a-version"), null);
});

test("Git variable aliases resolve without echoing secrets", () => {
  assert.deepEqual(resolveGitVariables({
    GIT_ADDRESS: "https://github.com/example/repo",
    BRANCH: "stable",
    USERNAME: "example",
    ACCESS_TOKEN: "secret-value"
  }), {
    repository: "https://github.com/example/repo",
    branch: "stable",
    username: "example",
    token: "secret-value"
  });
  assert.deepEqual(resolveGitVariables({ GIT_REPO_ADDRESS: " ", GIT_ADDRESS: "public-url" }).repository, "public-url");
});

test("allocation port detection only accepts valid integer ports", () => {
  assert.deepEqual(detectAllocationPort({ SERVER_PORT: "25565" }), { port: 25565, source: "SERVER_PORT" });
  assert.deepEqual(detectAllocationPort({ PORT: "8080" }), { port: 8080, source: "PORT" });
  assert.equal(detectAllocationPort({ SERVER_PORT: "0", PORT: "not-a-port" }), null);
});

test("npm lifecycle script flag is selected only for supported npm versions", () => {
  assert.equal(npmSupportsAllowScripts(parseVersion("10.9.0")), false);
  assert.equal(npmSupportsAllowScripts(parseVersion("11.15.0")), false);
  assert.equal(npmSupportsAllowScripts(parseVersion("11.16.0")), true);
  assert.equal(npmSupportsAllowScripts(parseVersion("12.2.1")), true);
});

const {
  parseGithubRepository,
  safeArchivePath,
  gitEnvironment
} = require("../admin/universal-startup-loader.js");

test("GitHub repository URL parser accepts HTTPS and SSH forms", () => {
  assert.equal(parseGithubRepository("https://github.com/example/project"), "example/project");
  assert.equal(parseGithubRepository("https://github.com/example/project.git"), "example/project");
  assert.equal(parseGithubRepository("git@github.com:example/project.git"), "example/project");
  assert.throws(() => parseGithubRepository("https://user:token@github.com/example/project"));
  assert.throws(() => parseGithubRepository("https://gitlab.com/example/project"));
});

test("archive path validation blocks absolute paths and traversal", () => {
  assert.equal(safeArchivePath("top-level/src/index.js"), "top-level/src/index.js");
  assert.equal(safeArchivePath("../../etc/passwd"), null);
  assert.equal(safeArchivePath("/etc/passwd"), null);
  assert.equal(safeArchivePath("C:/Windows/system.ini"), null);
});

test("startup loader reads common Git environment aliases and default repo", () => {
  assert.deepEqual(gitEnvironment({
    GIT_ADDRESS: "https://github.com/example/project",
    BRANCH: "stable",
    USERNAME: "reader",
    ACCESS_TOKEN: "secret"
  }), {
    repository: "https://github.com/example/project",
    branch: "stable",
    username: "reader",
    token: "secret"
  });
  assert.equal(gitEnvironment({}).repository, "https://github.com/trobotzzz/openclaw-ptero");
});
