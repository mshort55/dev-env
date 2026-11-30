# Update procedures

## Local version sync

Set each selected active version in both the shared template and local file, even if only the local value is stale or customized. Edit or add individual assignments. Preserve comments, permissions, and personal settings. If the local file is missing, initialize it from the updated template and report that host settings need review. Keep it private and outside the tracked diff.

## Python runtime and locks

Select the latest stable Python 3.x minor and its latest stable patch. Align CI, lock compilation, and the workstation runtime. Trace the interpreter that actually starts each server. Workspace setup currently calls `/usr/bin/python3`. If Ubuntu supplies an older minor, install the selected release alongside the system interpreter and point the affected installers and launchers to it.

Regenerate both locks when the Python minor changes. Follow each lock header’s uv compile recipe with the selected minor and hash generation. Add `--upgrade` on a full refresh. Clean-install each lock with hash checking in a separate environment running the selected release. Verify the registered Workspace launcher and both Jira clients with that interpreter.

## Jira checkout

1. Inspect the sibling checkout’s status, branch, upstream, and remote identity. For an audit, compare its HEAD and the CI fetch SHA with the published tracking-branch tip via `git ls-remote`.
2. For an update, set `jira_dir` to the checkout in the inventory. In a clean checkout on its tracking branch, try a noninteractive fast-forward pull. With OpenSSH, run `GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes' git -C "$jira_dir" pull --ff-only`. An unlocked SSH agent key can satisfy authentication. Confirm HEAD equals the fetched upstream tip.
3. If authentication or branch state prevents the update, report the reason, leave Jira’s pins pending, and continue independent upgrades. After a successful pull, compare the full local commit with the CI pin even when Git reports “Already up to date.” Set CI to that reachable commit, regenerate the Jira lock from that checkout, and use CI’s hashed dependency and editable server install steps. Run `npm run check -- jira` against that installation. If verification fails, leave the sibling checkout at the pulled revision and report any difference from the retained CI pin.
