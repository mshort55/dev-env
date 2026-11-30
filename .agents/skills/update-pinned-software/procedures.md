# Update procedures

## Local version sync

Set each selected active version in both the shared template and local file, even if only the local value is stale or customized. Edit or add individual assignments. Preserve comments, permissions, and personal settings. If the local file is missing, initialize it from the updated template and report that host settings need review. Keep it private and outside the tracked diff.

## Python runtime and locks

Select the latest stable Python 3.x minor and its latest stable patch. Align CI, lock compilation, and the workstation runtime. Trace the interpreter that actually starts each server. The workstation uses uv and the checkout’s `.python-version` for Workspace and the Jira virtual environment. CI reads the same file.

Regenerate both locks when the Python minor changes. Follow each lock header’s uv compile recipe with the selected minor and hash generation. Add `--upgrade` on a full refresh. Clean-install each lock with hash checking in a separate environment running the selected release. Verify the registered Workspace launcher and both Jira clients with that interpreter.

## Jira checkout

1. Inspect the sibling checkout’s status, branch, upstream, and remote identity. For an audit, compare its HEAD and the CI fetch SHA with the published tracking-branch tip via `git ls-remote`.
2. For an update, run this command when the checkout is clean and on its tracking branch.

   ```bash
   GIT_TERMINAL_PROMPT=0 git -C /Repos/jira-mcp-server_stolostron \
     -c 'url.https://github.com/stolostron/.insteadOf=git@github.com:stolostron/' \
     pull --ff-only
   ```

3. If the checkout state or pull prevents the update, report the reason, leave Jira’s pins pending, and continue independent upgrades. After a successful pull, confirm HEAD matches the fetched upstream tip and compare the full local commit with the CI pin even when Git reports “Already up to date.” Set CI to that reachable commit, regenerate the Jira lock from that checkout, and use CI’s hashed dependency and editable server install steps. Run `npm run check -- jira` against that installation. If verification fails, leave the sibling checkout at the pulled revision and report any difference from the retained CI pin.
