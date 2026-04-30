import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const envPath = path.resolve(process.cwd(), ".env");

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

export async function loadJiraConfig() {
  if (existsSync(envPath)) {
    const localEnv = parseEnv(await readFile(envPath, "utf8"));
    for (const [key, value] of Object.entries(localEnv)) {
      if (!process.env[key]) process.env[key] = value;
    }
  }

  const authMode = process.env.JIRA_AUTH_MODE || "basic";
  const required =
    authMode === "oauth"
      ? ["JIRA_BASE_URL", "JIRA_CLOUD_ID", "JIRA_CLIENT_ID", "JIRA_CLIENT_SECRET", "JIRA_PROJECT_KEY"]
      : ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "JIRA_PROJECT_KEY"];
  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(
      `Missing Jira configuration: ${missing.join(", ")}. Copy .env.example to .env and fill it in.`
    );
  }

  return {
    authMode,
    baseUrl: process.env.JIRA_BASE_URL.replace(/\/+$/, ""),
    cloudId: process.env.JIRA_CLOUD_ID,
    email: process.env.JIRA_EMAIL,
    apiToken: process.env.JIRA_API_TOKEN,
    clientId: process.env.JIRA_CLIENT_ID,
    clientSecret: process.env.JIRA_CLIENT_SECRET,
    projectKey: process.env.JIRA_PROJECT_KEY,
    sessionIssueType: process.env.JIRA_SESSION_ISSUE_TYPE || "Task",
    bugIssueType: process.env.JIRA_BUG_ISSUE_TYPE || "Bug",
    goalIssueType: process.env.JIRA_GOAL_ISSUE_TYPE || "Task"
  };
}

export class JiraClient {
  constructor(config) {
    this.config = config;
    this.authHeader =
      config.authMode === "oauth"
        ? null
        : `Basic ${Buffer.from(`${config.email}:${config.apiToken}`).toString("base64")}`;
    this.oauthToken = null;
    this.oauthTokenExpiresAt = 0;
  }

  apiBaseUrl() {
    if (this.config.authMode === "oauth") {
      return `https://api.atlassian.com/ex/jira/${this.config.cloudId}`;
    }

    return this.config.baseUrl;
  }

  async authorizationHeader() {
    if (this.config.authMode !== "oauth") {
      return this.authHeader;
    }

    if (this.oauthToken && Date.now() < this.oauthTokenExpiresAt - 60_000) {
      return `Bearer ${this.oauthToken}`;
    }

    const body = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      grant_type: "client_credentials"
    });

    const response = await fetch("https://auth.atlassian.com/oauth/token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body
    });

    const bodyText = await response.text();
    const token = bodyText ? safeJson(bodyText) : null;

    if (!response.ok) {
      const detail = typeof token === "string" ? token : token?.error_description || token?.error || bodyText;
      throw new Error(`Jira OAuth token request failed (${response.status}): ${detail}`);
    }

    this.oauthToken = token.access_token;
    this.oauthTokenExpiresAt = Date.now() + Number(token.expires_in || 3600) * 1000;
    return `Bearer ${this.oauthToken}`;
  }

  async request(pathname, options = {}) {
    const response = await fetch(`${this.apiBaseUrl()}${pathname}`, {
      ...options,
      headers: {
        Authorization: await this.authorizationHeader(),
        Accept: "application/json",
        "Content-Type": "application/json",
        ...options.headers
      }
    });

    const bodyText = await response.text();
    const body = bodyText ? safeJson(bodyText) : null;

    if (!response.ok) {
      const detail = body?.errorMessages?.join("; ") || bodyText || response.statusText;
      throw new Error(`Jira request failed (${response.status}): ${detail}`);
    }

    return body;
  }

  async search(jql, fields = ["summary", "status", "issuetype", "priority", "labels", "updated"]) {
    return this.request("/rest/api/3/search/jql", {
      method: "POST",
      body: JSON.stringify({
        jql,
        maxResults: 100,
        fields
      })
    });
  }

  async createIssue(payload) {
    return this.request("/rest/api/3/issue", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function adfDocument(text) {
  const paragraphs = String(text || "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => ({
      type: "paragraph",
      content: [{ type: "text", text: paragraph }]
    }));

  return {
    type: "doc",
    version: 1,
    content: paragraphs.length > 0 ? paragraphs : [{ type: "paragraph" }]
  };
}
