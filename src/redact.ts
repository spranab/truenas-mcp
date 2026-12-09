/**
 * Secret redaction for everything this server returns to the MCP client.
 *
 * TrueNAS returns private key material and credentials in plain text from
 * several endpoints (certificates, SSH host keys, keychain key pairs, cloud
 * credentials, directory services, mail, UPS, SNMP, iSCSI...). Whatever this
 * server returns ends up in the model's context and in the client's logs, so
 * secrets are replaced before they leave. Redaction happens only at the output
 * boundary: handlers still see real values, so a read-modify-write can't write
 * a placeholder back to TrueNAS.
 *
 * Operators who need the raw values can set TRUENAS_MCP_SHOW_SECRETS=1.
 */

export const REDACTED = "[redacted by truenas-mcp]";

/** SSH host private keys: host_rsa_key, host_ed25519_key, ... (not *_pub). */
const HOST_PRIVATE_KEY = /^host_[a-z0-9]+_key$/;

/** Field names whose string value is a secret. Compared lowercased. */
const SECRET_SUFFIXES = ["password", "passwd", "passphrase", "secret", "token"];
const SECRET_NAMES = new Set([
  "privatekey",
  "private_key",
  "pass",
  "bindpw",
  "monpwd",
  "secret_access_key",
  "service_account_credentials",
  "routing_key",
  "service_key",
  "api_key",
  "v3_authkey",
  "v3_privkey",
]);

/** Alert services whose `url` is a webhook carrying its own token. */
const WEBHOOK_ALERT_TYPES = /^(slack|mattermost)$/i;

/** A PEM private key anywhere in a string, whatever the field is called. */
const PEM_PRIVATE_KEY =
  /-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/g;

export function isSecretField(name: string): boolean {
  const key = name.toLowerCase();
  return (
    SECRET_NAMES.has(key) ||
    HOST_PRIVATE_KEY.test(key) ||
    SECRET_SUFFIXES.some((suffix) => key.endsWith(suffix))
  );
}

export function showSecrets(): boolean {
  return /^(1|true|yes)$/i.test(process.env.TRUENAS_MCP_SHOW_SECRETS || "");
}

function redactString(value: string): string {
  return value.replace(PEM_PRIVATE_KEY, REDACTED);
}

/**
 * A copy of `value` with secrets replaced. Only non-empty strings are
 * replaced: numbers (e.g. a keychain credential id in `private_key`),
 * booleans and nulls under a secret-looking name stay as they are.
 */
export function redactSecrets<T>(value: T): T {
  if (showSecrets()) return value;
  return walk(value, undefined, undefined) as T;
}

/**
 * Names that are only secret in context:
 * - `key` in a cloud credential's `provider`/`attributes` (B2, Azure, Swift);
 * - `file` in a Kerberos keytab entry (`{id, name, file}`, base64 keytab);
 * - `url` of a Slack or Mattermost alert service (a webhook with its token).
 */
function isSecretInContext(
  key: string,
  obj: Record<string, unknown>,
  parentKey: string | undefined,
  parent: Record<string, unknown> | undefined
): boolean {
  if (key === "key" && (parentKey === "provider" || parentKey === "attributes")) return true;
  if (key === "file" && "name" in obj && "id" in obj && Object.keys(obj).length <= 3) return true;
  if (key === "url" && parentKey === "attributes") {
    const type = obj.type ?? parent?.type;
    return typeof type === "string" && WEBHOOK_ALERT_TYPES.test(type);
  }
  return false;
}

function walk(
  value: unknown,
  parentKey: string | undefined,
  parent: Record<string, unknown> | undefined
): unknown {
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, parentKey, parent));
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(obj)) {
      const secret =
        typeof inner === "string" &&
        inner !== "" &&
        (isSecretField(key) || isSecretInContext(key, obj, parentKey, parent));
      out[key] = secret ? REDACTED : walk(inner, key, obj);
    }
    return out;
  }
  return value;
}

/**
 * Redact a text block a handler already rendered. JSON is parsed, redacted
 * and re-rendered with the same 2-space indent; anything else only loses PEM
 * private keys.
 */
export function redactText(text: string): string {
  if (showSecrets()) return text;
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(walk(JSON.parse(text), undefined, undefined), null, 2);
    } catch {
      // Not JSON after all.
    }
  }
  return redactString(text);
}

type TextContent = { type: "text"; text: string };

/**
 * The MCP response for whatever a handler returned, with secrets redacted:
 * an MCP-shaped response has each text item redacted, a string is redacted as
 * text, and anything else is redacted and rendered as JSON.
 */
export function renderToolResult(result: unknown): { content: TextContent[] } {
  if (result && typeof result === "object" && "content" in (result as Record<string, unknown>)) {
    const shaped = result as { content: TextContent[] };
    return {
      ...shaped,
      content: shaped.content.map((item) =>
        item.type === "text" ? { ...item, text: redactText(item.text) } : item
      ),
    };
  }
  return {
    content: [
      {
        type: "text",
        text:
          typeof result === "string"
            ? redactText(result)
            : JSON.stringify(redactSecrets(result), null, 2),
      },
    ],
  };
}
