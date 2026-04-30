import { JiraClient, loadJiraConfig } from "./jira-client.mjs";

async function main() {
  const config = await loadJiraConfig();
  const client = new JiraClient(config);
  const result = await client.request("/rest/api/3/project/search?maxResults=50");
  const projects = result.values || [];

  if (projects.length === 0) {
    console.log("No visible Jira projects for this credential.");
    return;
  }

  for (const project of projects) {
    console.log(`${project.key}\t${project.name}\t${project.projectTypeKey}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
