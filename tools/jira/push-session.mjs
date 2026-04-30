import { readFile } from "node:fs/promises";
import path from "node:path";
import { JiraClient, adfDocument, loadJiraConfig } from "./jira-client.mjs";

function list(title, items) {
  if (!items || items.length === 0) return "";
  return `${title}\n${items.map((item) => `- ${item}`).join("\n")}`;
}

function sessionDescription(report) {
  return [
    report.summary,
    list("Completed", report.completed),
    list("Next", report.next),
    list("Links", report.links)
  ]
    .filter(Boolean)
    .join("\n\n");
}

function buildIssuePayload(config, issueType, summary, description, labels = []) {
  return {
    fields: {
      project: { key: config.projectKey },
      issuetype: { name: issueType },
      summary,
      description: adfDocument(description),
      labels: ["codex-session", ...labels]
    }
  };
}

async function createReportIssues(config, client, report) {
  const created = [];
  const session = await client.createIssue(
    buildIssuePayload(
      config,
      config.sessionIssueType,
      report.title || "Codex session update",
      sessionDescription(report),
      ["session-summary"]
    )
  );
  created.push(session);

  for (const goal of report.goals || []) {
    const description = [goal.description, goal.status ? `Status: ${goal.status}` : ""]
      .filter(Boolean)
      .join("\n\n");
    created.push(
      await client.createIssue(
        buildIssuePayload(config, config.goalIssueType, goal.title, description, ["goal"])
      )
    );
  }

  for (const bug of report.bugs || []) {
    const description = [bug.description, bug.severity ? `Severity: ${bug.severity}` : ""]
      .filter(Boolean)
      .join("\n\n");
    created.push(
      await client.createIssue(
        buildIssuePayload(config, config.bugIssueType, bug.title, description, ["bug"])
      )
    );
  }

  return created;
}

async function main() {
  const reportPath = process.argv[2];

  if (!reportPath) {
    throw new Error("Usage: npm run jira:push-session -- tools/jira/session-template.json");
  }

  const absoluteReportPath = path.resolve(process.cwd(), reportPath);
  const report = JSON.parse(await readFile(absoluteReportPath, "utf8"));
  const config = await loadJiraConfig();
  const client = new JiraClient(config);
  const created = await createReportIssues(config, client, report);

  console.log(`Created ${created.length} Jira issues:`);
  for (const issue of created) {
    console.log(`- ${issue.key}: ${config.baseUrl}/browse/${issue.key}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
