---
name: update-pinned-software
description: Refresh dev-env software pins and lockfiles, update a named tool, or audit available version upgrades.
---

# Update pinned software

A full refresh covers every row below, including compatible indirect dependencies. A targeted update covers the named software and its affected rows. An audit reports available updates and blockers using read-only lookups.

## Where versions are pinned

Paths are relative to the checkout root. The container files below are in `.devcontainer/dev/`.

| Location | Pins and update rules |
| --- | --- |
| `.env.example` and local `.env` | Workstation tool and runtime versions in `*_VERSION` assignments. Trace them through Compose, the Dockerfile, and setup scripts to a working installer. Keep Node on 24.x. OpenShift supplies both oc and kubectl. HCP and Rust currently have no installer. Flag unused settings. [Local sync](procedures.md#local-version-sync) |
| `Dockerfile` | Ubuntu base image in `FROM`. Refresh the official 24.04 digest, confirm its Linux ARM64 and AMD64 manifests, and update the provenance comment. |
| `devcontainer.json` and `devcontainer-lock.json` | **Features** use OCI version tags and a generated digest lock. Regenerate it with the Dev Container CLI for this configuration. **Moby and Buildx** use separate feature options with Ubuntu 24.04 package suffixes available for both architectures. Preserve feature switches. **VS Code extensions** use Marketplace publisher IDs and exact versions in `customizations.vscode.extensions`. Check editor and platform compatibility. |
| `package.json` and `package-lock.json` | Exact npm dependencies, dev dependencies, overrides, and resolved indirect versions. Preserve override intent and keep `@types/node` on 24.x. Resolve with npm under the selected Node runtime, then run `npm ci`. |
| `requirements/workspace-mcp.in` → `requirements/workspace-mcp.txt` | Workspace MCP direct version and hashed Python dependency lock. Match the direct requirement to `WORKSPACE_MCP_VERSION` in the workstation defaults. [Python procedure](procedures.md#python-runtime-and-locks) |
| `/Repos/jira-mcp-server_stolostron/pyproject.toml` + `requirements/jira-build.in` → `requirements/jira-mcp.txt` | The checked-out Jira server supplies runtime requirements. The local input adds build dependencies. Their generated lock pins packages and hashes. [Jira procedure](procedures.md#jira-checkout) |
| `.github/workflows/verify.yml` | **Actions** use full commit SHAs with release comments. Resolve stable tags to commits and update every use. **Runners** stay on Ubuntu 24.04 with native ARM64 and AMD64 image builds. **Python** comes from `.python-version` for setup-uv and Jira venv creation. **Jira** uses a separate fetch SHA that must match the verified sibling checkout. Node and uv read the workstation defaults. |

## Run the update

1. **Inventory.** Record existing edits. Trace each in-scope pin to its consumer and search tracked files for new pin locations. Preserve floating channels, packages owned by the mounted workspace, and historical test fixtures. Update test expectations when the live behavior they assert changes.
2. **Select.** Use the publisher’s registry, release list, or package feed to find the latest eligible stable release, including majors. Check exact ARM64 and AMD64 assets or source-build requirements. Apply the platform rules above and in the linked procedures unless the user requests a platform change. Report newer platform lines separately. End an audit here.
3. **Apply.** Update each pin, its mirrors, and generated locks together. Try a scoped fix for packaging or API changes. If the upgrade fails, restore this run’s edits for that group, reconcile shared locks, and rerun affected checks. Keep independent passing updates and the user’s prior edits.
4. **Verify.** Follow [verify-dev-env](../verify-dev-env/SKILL.md) and the [repository verification guide](../../../README.md#verification). Check that affected commands load the selected versions. Run the full suite for a full refresh where available. For image inputs, verify native ARM64 and AMD64 image builds locally or in CI and record the engine and evidence directory for each. Leave the active workstation running.
5. **Report.** Account for every in-scope pin. Group current pins and list changed versions, upstream sources, local sync, Jira commit, and verification evidence. Identify failures, unavailable checks, and remaining Podman CI or Mac rebuild steps. Leave a local diff for review. Commit or publish only on explicit request.
