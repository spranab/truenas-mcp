// Secrets never leave the server (issue #2). Run with `npm test`, which
// builds first. The end-to-end tests drive the real MCP server against a fake
// TrueNAS REST API that returns the shapes TrueNAS uses for secret material.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer } from "../dist/index.js";
import { REDACTED, redactSecrets, redactText, renderToolResult } from "../dist/redact.js";
import { TrueNASClient } from "../dist/client.js";

const PEM_KEY =
  "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC-SECRET-CERT-KEY\n-----END PRIVATE KEY-----\n";
const PEM_CERT = "-----BEGIN CERTIFICATE-----\nMIIDdzCCAl+gAwIBAgIEPUBLIC\n-----END CERTIFICATE-----\n";
const SSH_KEY =
  "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA-SECRET-HOST-KEY\n-----END OPENSSH PRIVATE KEY-----\n";

// Every value containing SECRET must be gone from every response.
const FIXTURES = {
  "/certificate": [
    { id: 1, name: "web", certificate: PEM_CERT, privatekey: PEM_KEY, fingerprint: "AA:BB", san: ["DNS:nas"] },
  ],
  // Not PEM-shaped, so only the field name can catch it.
  "/certificate/id/1": { id: 1, name: "web", certificate: PEM_CERT, privatekey: "SECRET-RAW-KEY", until: "2027" },
  "/ssh": {
    tcpport: 22,
    passwordauth: false,
    host_rsa_key: "SECRET-RSA-HOST-KEY",
    host_rsa_key_pub: "ssh-rsa AAAAB3PUBLIC",
    host_ed25519_key: SSH_KEY,
    host_ed25519_key_pub: "ssh-ed25519 AAAAC3PUBLIC",
  },
  "/keychaincredential": [
    { id: 1, name: "kp", type: "SSH_KEY_PAIR", attributes: { private_key: SSH_KEY, public_key: "ssh-ed25519 AAAAPUBLIC" } },
    { id: 2, name: "conn", type: "SSH_CREDENTIALS", attributes: { host: "backup", private_key: 1, username: "root" } },
  ],
  "/cloudsync/credentials": [
    { id: 1, name: "s3", provider: { type: "S3", access_key_id: "AKIAPUBLIC", secret_access_key: "SECRET-S3" } },
    { id: 2, name: "b2", provider: { type: "B2", account: "acct", key: "SECRET-B2" } },
    { id: 3, name: "gcs", provider: { type: "GOOGLE_CLOUD_STORAGE", service_account_credentials: "{\"SECRET-GCS\":1}" } },
    { id: 4, name: "drive", provider: { type: "GOOGLE_DRIVE", token: "SECRET-DRIVE-TOKEN" } },
  ],
  "/vm": [{ id: 1, name: "vm1", devices: [{ attributes: { dtype: "DISPLAY", password: "SECRET-VNC" } }] }],
  "/alertservice": [
    { id: 1, name: "slack", attributes: { type: "Slack", url: "https://hooks.slack.com/services/SECRET-WEBHOOK" } },
    { id: 2, name: "tg", attributes: { type: "Telegram", bot_token: "SECRET-TG", chat_ids: [1] } },
    { id: 3, name: "mail", attributes: { type: "Mail", email: "ops@example.com" } },
  ],
  "/kerberos/keytab": [{ id: 1, name: "AD", file: "SECRET-KEYTAB-BASE64" }],
};

let server;
let baseUrl;
const requested = [];
let client;

before(async () => {
  server = http.createServer((req, res) => {
    const path = req.url.split("?")[0].replace(/^\/api\/v2\.0/, "");
    requested.push(req.url);
    if (req.method === "POST" && path === "/certificate") {
      // A validation error that echoes the submitted key back.
      res.writeHead(422, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: `certificate_create.privatekey: invalid key ${PEM_KEY}` }));
      return;
    }
    const body = FIXTURES[path];
    res.writeHead(body === undefined ? 404 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body ?? { message: "not found" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const mcp = createServer({ baseUrl, apiKey: "test-key" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
});

after(async () => {
  await client?.close();
  await new Promise((r) => server.close(r));
});

/** Run an action, following the registry's "belongs to category" hint. */
async function run(action, params = {}, category = "unknown") {
  for (let i = 0; i < 2; i++) {
    const r = await client.callTool({ name: "truenas", arguments: { category, action, params } });
    const text = r.content.map((c) => c.text).join("\n");
    // The hint arrives inside JSON, so its quotes may be escaped.
    const hint = /belongs to category \\?"([a-z_]+)\\?"/.exec(text);
    if (!hint) return text;
    category = hint[1];
  }
  throw new Error(`could not find the category of ${action}`);
}

function assertNoSecrets(text, label) {
  assert.ok(!text.includes("SECRET"), `${label} leaked a secret:\n${text}`);
  assert.ok(!/BEGIN [A-Z ]*PRIVATE KEY/.test(text), `${label} leaked a private key`);
}

for (const [action, params, keeps] of [
  ["certificate_list", {}, ["BEGIN CERTIFICATE", "AA:BB"]],
  ["certificate_get", { id: 1 }, ["BEGIN CERTIFICATE", "2027"]],
  ["ssh_config", {}, ["ssh-rsa AAAAB3PUBLIC", "ssh-ed25519 AAAAC3PUBLIC"]],
  ["keychaincredential_list", {}, ["ssh-ed25519 AAAAPUBLIC", "\"private_key\": 1"]],
  ["cloudsync_credentials_list", {}, ["AKIAPUBLIC", "acct"]],
  ["vm_list", {}, ["DISPLAY"]],
  ["alertservice_list", {}, ["ops@example.com", "Telegram"]],
  ["kerberos_keytab_list", {}, ["AD"]],
]) {
  test(`${action}: secrets are redacted, public fields kept`, async () => {
    const text = await run(action, params);
    assertNoSecrets(text, action);
    assert.ok(text.includes(REDACTED), `${action}: nothing was redacted:\n${text}`);
    for (const keep of keeps) assert.ok(text.includes(keep), `${action} lost ${keep}`);
  });
}

test("truenas_api_call is redacted and takes a full /api/v2.0 path", async () => {
  requested.length = 0;
  const text = await run("truenas_api_call", { method: "GET", path: "/api/v2.0/certificate" });
  assertNoSecrets(text, "truenas_api_call");
  assert.ok(text.includes("BEGIN CERTIFICATE"));
  assert.deepEqual(requested, ["/api/v2.0/certificate"]);
});

test("resources are redacted", async () => {
  const r = await client.readResource({ uri: "truenas://vms" });
  const text = r.contents.map((c) => c.text).join("\n");
  assertNoSecrets(text, "truenas://vms");
  assert.ok(text.includes("DISPLAY"));
});

test("client.url doesn't double the /api/v2.0 prefix", () => {
  const c = new TrueNASClient({ baseUrl: "https://nas/", apiKey: "k" });
  assert.equal(c.url("/pool"), "https://nas/api/v2.0/pool");
  assert.equal(c.url("pool"), "https://nas/api/v2.0/pool");
  assert.equal(c.url("/api/v2.0/pool"), "https://nas/api/v2.0/pool");
  assert.equal(c.url("/api/v2.0"), "https://nas/api/v2.0/");
  assert.equal(c.url("/api/v2.0pool"), "https://nas/api/v2.0/api/v2.0pool");
});

test("redaction leaves non-secret values and types alone", () => {
  const input = { passwordauth: true, password: "", private_key: 7, token: null, name: "x", list: [1, "a"] };
  assert.deepEqual(redactSecrets(input), input);
});

test("redactText handles non-JSON text and PEM keys in any field", () => {
  assert.equal(redactText(`key:\n${PEM_KEY}`).includes("SECRET"), false);
  assert.equal(redactText("plain text"), "plain text");
  assert.ok(!redactText(JSON.stringify({ notes: PEM_KEY })).includes("SECRET"));
});

test("TRUENAS_MCP_SHOW_SECRETS=1 turns redaction off", () => {
  process.env.TRUENAS_MCP_SHOW_SECRETS = "1";
  try {
    assert.equal(redactSecrets({ password: "p" }).password, "p");
  } finally {
    delete process.env.TRUENAS_MCP_SHOW_SECRETS;
  }
});

test("renderToolResult redacts every shape a handler can return", () => {
  const raw = { ssh: { host_rsa_key: "SECRET-1", host_rsa_key_pub: "ssh-rsa PUB" } };
  const fromObject = renderToolResult(raw).content[0].text;
  assert.ok(!fromObject.includes("SECRET") && fromObject.includes("ssh-rsa PUB"), fromObject);

  const fromString = renderToolResult(JSON.stringify(raw)).content[0].text;
  assert.ok(!fromString.includes("SECRET") && fromString.includes("ssh-rsa PUB"), fromString);

  const shaped = { content: [{ type: "text", text: JSON.stringify(raw) }] };
  const fromShaped = renderToolResult(shaped).content[0].text;
  assert.ok(!fromShaped.includes("SECRET") && fromShaped.includes("ssh-rsa PUB"), fromShaped);
});

test("an API error that echoes a private key is redacted", async () => {
  const text = await run("truenas_api_call", { method: "POST", path: "/certificate", body: "{}" });
  assert.ok(text.includes("TrueNAS API error 422"), text);
  assertNoSecrets(text, "API error");
});
