import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { JiraClient, loadJiraConfig } from "./jira-client.mjs";

const outDir = path.resolve(process.cwd(), "tools/jira/out");

function countBy(items, selector) {
  return items.reduce((counts, item) => {
    const key = selector(item) || "Unknown";
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function pct(value, total) {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderBarRows(counts, total) {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => {
      const width = pct(count, total);
      return `
        <div class="bar-row">
          <div class="bar-label">${escapeHtml(name)}</div>
          <div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div>
          <div class="bar-count">${count}</div>
        </div>`;
    })
    .join("");
}

function renderIssueRows(issues) {
  return issues
    .slice(0, 20)
    .map((issue) => {
      const fields = issue.fields;
      return `
        <tr>
          <td><a href="${issue.self.replace(/\/rest\/api\/3\/issue\/.*/, `/browse/${issue.key}`)}">${escapeHtml(issue.key)}</a></td>
          <td>${escapeHtml(fields.summary)}</td>
          <td>${escapeHtml(fields.issuetype?.name)}</td>
          <td>${escapeHtml(fields.status?.name)}</td>
          <td>${escapeHtml(fields.priority?.name || "None")}</td>
        </tr>`;
    })
    .join("");
}

function buildHtml({ projectKey, generatedAt, issues, byStatus, byType, byPriority }) {
  const total = issues.length;
  const doneCount = Object.entries(byStatus)
    .filter(([status]) => /done|closed|resolved/i.test(status))
    .reduce((sum, [, count]) => sum + count, 0);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(projectKey)} Jira Status</title>
  <style>
    :root {
      color-scheme: dark;
      font-family: Inter, Segoe UI, Arial, sans-serif;
      background: #121514;
      color: #f3f5ef;
    }

    body {
      margin: 0;
      background:
        radial-gradient(circle at 20% 0%, rgba(226, 73, 48, 0.18), transparent 30rem),
        radial-gradient(circle at 85% 15%, rgba(40, 160, 120, 0.15), transparent 28rem),
        #121514;
    }

    main {
      max-width: 1120px;
      margin: 0 auto;
      padding: 32px 20px 48px;
    }

    header {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      align-items: end;
      margin-bottom: 24px;
    }

    h1, h2 {
      margin: 0;
      line-height: 1.1;
      letter-spacing: 0;
    }

    h1 {
      font-size: 34px;
    }

    h2 {
      font-size: 18px;
      margin-bottom: 14px;
    }

    .muted {
      color: #aab0a8;
      font-size: 14px;
    }

    .grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }

    .panel {
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 8px;
      background: rgba(22, 26, 24, 0.78);
      padding: 16px;
    }

    .metric {
      font-size: 32px;
      font-weight: 750;
      margin-bottom: 4px;
    }

    .charts {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 16px;
    }

    .bar-row {
      display: grid;
      grid-template-columns: 88px 1fr 32px;
      gap: 10px;
      align-items: center;
      margin: 12px 0;
      font-size: 13px;
    }

    .bar-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .bar-track {
      height: 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.11);
      overflow: hidden;
    }

    .bar-fill {
      height: 100%;
      min-width: 4px;
      background: linear-gradient(90deg, #f26f4f, #65cfa6);
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }

    th, td {
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      padding: 10px 8px;
      text-align: left;
      vertical-align: top;
    }

    th {
      color: #ccd1c8;
      font-weight: 650;
    }

    a {
      color: #79d9b3;
      text-decoration: none;
    }

    @media (max-width: 820px) {
      header, .grid, .charts {
        grid-template-columns: 1fr;
        display: grid;
      }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>${escapeHtml(projectKey)} Project Status</h1>
        <div class="muted">Generated ${escapeHtml(generatedAt)}</div>
      </div>
      <div class="muted">Source: Jira Cloud project issues</div>
    </header>

    <section class="grid">
      <div class="panel"><div class="metric">${total}</div><div class="muted">Tracked issues</div></div>
      <div class="panel"><div class="metric">${doneCount}</div><div class="muted">Done or resolved</div></div>
      <div class="panel"><div class="metric">${total - doneCount}</div><div class="muted">Open work</div></div>
      <div class="panel"><div class="metric">${pct(doneCount, total)}%</div><div class="muted">Completion signal</div></div>
    </section>

    <section class="charts">
      <div class="panel"><h2>Status</h2>${renderBarRows(byStatus, total)}</div>
      <div class="panel"><h2>Goals, Bugs, Tasks</h2>${renderBarRows(byType, total)}</div>
      <div class="panel"><h2>Priority</h2>${renderBarRows(byPriority, total)}</div>
    </section>

    <section class="panel">
      <h2>Latest Project Items</h2>
      <table>
        <thead>
          <tr><th>Key</th><th>Summary</th><th>Type</th><th>Status</th><th>Priority</th></tr>
        </thead>
        <tbody>${renderIssueRows(issues)}</tbody>
      </table>
    </section>
  </main>
</body>
</html>`;
}

async function main() {
  const config = await loadJiraConfig();
  const client = new JiraClient(config);
  const jql = `project = ${config.projectKey} ORDER BY updated DESC`;
  const result = await client.search(jql);
  const issues = result.issues || [];
  const dashboard = {
    projectKey: config.projectKey,
    generatedAt: new Date().toISOString(),
    total: issues.length,
    issues,
    byStatus: countBy(issues, (issue) => issue.fields.status?.name),
    byType: countBy(issues, (issue) => issue.fields.issuetype?.name),
    byPriority: countBy(issues, (issue) => issue.fields.priority?.name || "None")
  };

  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, "status.json"), JSON.stringify(dashboard, null, 2));
  await writeFile(path.join(outDir, "status.html"), buildHtml(dashboard));

  console.log(`Wrote ${path.join(outDir, "status.html")}`);
  console.log(`Fetched ${issues.length} Jira issues for ${config.projectKey}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
