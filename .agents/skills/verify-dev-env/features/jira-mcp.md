# Jira MCP

Claude Code and Codex can connect to the installed Jira MCP server using the Jira credentials in the user's environment.

## Sub-features

- `jira-register` repeats registration in both clients, preserves unrelated settings and keeps the access token out of the saved configuration.
- `jira-connect` starts each client's registered server and checks that each one contacts the disposable Jira endpoint.

## How to get to it (user POV)

- Rebuild the development container to register both clients during post-create.
- To repeat registration from the checkout, run `node scripts/setup/setup-jira-mcp.ts claude` for Claude Code or `node scripts/setup/setup-jira-mcp.ts` for Codex.
- Inspect the connection with `claude mcp list` or open Codex and inspect its MCP tools.

## Driving it with verify-dev-env

Preconditions: Run `npm ci` with the pinned Node version. Confirm `command -v claude codex python3` lists all three tools and `python3 -c 'import jira_mcp_server'` succeeds.

- **Register and connect.** From the checkout root, run the following in a shell. The harness creates private client homes, starts a Jira fixture on a loopback port and runs both setup commands.

  ```sh
  (
    mkdir -p verifications/evidence || exit 1
    proof=$(mktemp -d verifications/evidence/jira-XXXXXXXX) || exit 1
    echo "$proof"
    npm run check -- jira > "$proof/check.log" 2>&1
    status=$?
    echo "$status" > "$proof/check.exit"
    exit "$status"
  )
  ```

- **Inspect the result.** Read `check.log` and `check.exit` in the printed directory. Expect four passing tests and exit code 0. The two-client test requires Claude to report Connected, Codex to advertise `search_issues`, and each client to trigger a request to the fixture's `/myself` endpoint.

## Gotchas

- The harness exercises the installed clients and server with fixture credentials. Production Jira access and host post-create require separate evidence.
- The fixture intercepts the server's startup Git fetch. Teardown removes the test homes and closes the loopback server. The check log remains in the evidence directory.
