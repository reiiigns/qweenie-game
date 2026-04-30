import { JiraClient, loadJiraConfig } from "./jira-client.mjs";

const permissions = [
  "BROWSE_PROJECTS",
  "CREATE_ISSUES",
  "EDIT_ISSUES",
  "ADD_COMMENTS",
  "ASSIGN_ISSUES",
  "TRANSITION_ISSUES",
  "LINK_ISSUES"
];

async function main() {
  const config = await loadJiraConfig();
  const client = new JiraClient(config);
  const query = new URLSearchParams({
    projectKey: config.projectKey,
    permissions: permissions.join(",")
  });
  const result = await client.request(`/rest/api/3/mypermissions?${query}`);

  for (const key of permissions) {
    const permission = result.permissions?.[key];
    const granted = permission?.havePermission ? "yes" : "no";
    console.log(`${key}\t${granted}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
