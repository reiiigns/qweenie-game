import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

function parseEnv(text) {
  const parsed = {};

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const equalsIndex = line.indexOf("=");
    if (equalsIndex === -1) continue;

    const key = line.slice(0, equalsIndex).trim();
    let value = line.slice(equalsIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    parsed[key] = value;
  }

  return parsed;
}

async function readLocalEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return {};
  return parseEnv(await readFile(envPath, "utf8"));
}

function normalizeBaseUrl(value) {
  if (!value) return null;
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!/^https:\/\/[^/]+\.atlassian\.net$/i.test(trimmed)) {
    throw new Error("Expected an Atlassian site URL like https://your-domain.atlassian.net");
  }
  return trimmed;
}

async function main() {
  const localEnv = await readLocalEnv();
  const baseUrl = normalizeBaseUrl(process.argv[2] || localEnv.JIRA_BASE_URL || process.env.JIRA_BASE_URL);

  if (!baseUrl) {
    throw new Error("Usage: npm run jira:cloud-id -- https://your-domain.atlassian.net");
  }

  const response = await fetch(`${baseUrl}/_edge/tenant_info`, {
    headers: { Accept: "application/json" }
  });

  if (!response.ok) {
    throw new Error(`Could not fetch cloud ID from ${baseUrl}: ${response.status} ${response.statusText}`);
  }

  const tenant = await response.json();
  if (!tenant.cloudId) {
    throw new Error(`No cloudId found in tenant_info response from ${baseUrl}`);
  }

  console.log(tenant.cloudId);
  console.log(`Add this to .env as JIRA_CLOUD_ID=${tenant.cloudId}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
