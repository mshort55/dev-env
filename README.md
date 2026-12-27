# dev-env

Personal development container for CLI, cloud, Kubernetes, and AI-assisted work.
Includes language runtimes, development tools, shell configuration, and optional
KeePass-based credential setup.

## Setup

For an always-on Linux VM, use the [headless profile](#headless-vm) below.
The workstation and headless profiles build the same image on native Linux
ARM64 and AMD64 engines.

1. Install VS Code with Dev Containers and configure your container engine.
   The current configuration uses Podman; on macOS, configure VS Code's
   `dev.containers.dockerPath` as `podman` and enable Compose in Podman Desktop.
2. Copy `.env.example` to `.env`. Set your container username and UID, host mount
   paths, and the repository's container path (`DEV_ENV_DIR`). See
   [.env.example](.env.example) for available settings.
3. Check the configured host directories before opening the container.

   - In the [workspace directory](GLOSSARY.md) (`HOST_WORKSPACE_DIR`), place
     your settings files at `.claude/settings.json` and
     `.claude/ccstatusline/settings.json`.
   - In the repositories directory (`HOST_REPOS_DIR`), place the `dev-env`
     checkout where it will be mounted at `DEV_ENV_DIR` (default `/Repos/dev-env`).
     Place the Jira MCP checkout directly under `HOST_REPOS_DIR` as `jira-mcp-server_stolostron`.
     Keep `REPOS_DIR_NAME=Repos` so the Jira checkout is available at the exact
     path used by [post-create.ts](scripts/container/post-create.ts),
     `/Repos/jira-mcp-server_stolostron`.

4. Open this repository in VS Code and choose **Reopen in Container**.
   Select `.devcontainer/dev/devcontainer.json` for the workstation if prompted.
   Enter your KeePass master password if credential setup is enabled.

If you change `WORKSPACE_DIR_NAME`, also update `workspaceFolder` in
[devcontainer.json](.devcontainer/dev/devcontainer.json).

### Headless VM

The [Headless VM profile](.devcontainer/headless/devcontainer.json) runs as
`dev` under rootless Podman. Use one profile per Podman account. Both reserve
that name. The Fedora playbooks in the `home` repository provision the runtime
files, prepare the bind mounts, run creation and manage the systemd user service.
Edit managed files on the controller and use the explicit rebuild action to
deploy changes. Keep your projects in sibling directories under `~/Repos`.

To use this profile on a separate, unmanaged Linux host, install the Dev
Container CLI and a Compose provider for Podman. Follow step 2 above, match
the UID from `id -u`, and create the host directories named in `.env`. Run
from the repository root while connected to the Internet.

```sh
devcontainer up --docker-path podman --workspace-folder "$PWD" \
  --config "$PWD/.devcontainer/headless/devcontainer.json"
```

On the VM, use `podman exec -it dev bash` or attach VS Code to the running
container. Closing the editor leaves it running. On a managed VM, check
`systemctl --user status dev-env.service` and `podman logs dev` if it fails
to start. Boot resumes the existing container without installing software.

Creation skips the workstation Claude settings, Jira setup and KeePass prompt.
New shells skip automatic keyring startup. To opt in to credentials, provide
your own database inside a mounted directory, then run
`KEEPASS_DB_PATH=/path/to/database.kdbx node "$DEV_ENV_DIR/scripts/setup/bootstrap-secrets.ts"`
inside the container. This writes credential files that can survive a restart.
Open a fresh shell and use `dev-keys open 15m` to unlock configured keys
temporarily. Use `dev-keys close` to end the session early.

Docker-in-Docker runs privileged within the rootless Podman user namespace.
Only mount directories you trust the development tools to read and modify.

## Configuration and persistence

Host directories mounted by [compose.yml](.devcontainer/dev/compose.yml) persist
across rebuilds. Other container-local files may be lost when rebuilding.

[post-create.ts](scripts/container/post-create.ts) configures each new container.
It copies some user settings from the workspace directory, replacing local copies.
Edit the source files in the workspace directory to keep changes across rebuilds. This setup does not
rerun on ordinary container restarts.

Credentials come from the optional KeePass database configured in `.env`.
To refresh them, run `node "$DEV_ENV_DIR/scripts/setup/bootstrap-secrets.ts"` inside
the container, then open a new terminal.

Container creation runs `node scripts/setup/setup-codex.ts` to install the developer’s
Codex CLI and update an existing managed daemon. To verify this lifecycle in
disposable homes, run `node --test tests/codex-install-lifecycle.ts` with network access.
To repeat Jira registration inside the container, run `node scripts/setup/setup-jira-mcp.ts claude`
for Claude Code or `node scripts/setup/setup-jira-mcp.ts` for Codex from the checkout.
Container creation also registers the Red Hat documentation server for Codex.
Run `codex mcp login red-hat-documentation` inside the container to sign in.

### Restricted Codex sessions

These instructions apply to the workstation profile. The Fedora VM keeps the
workspace and repositories private to the developer account. Use `codex` as
that user on the VM.

Run `agent-run` from a project checkout to start Codex as the `agent` user.
On first use, the launcher installs Codex in the agent’s home and Codex prompts
for a separate login. The home lasts for the lifetime of the container. After a
rebuild, the first restricted session installs Codex again and prompts you to sign in.
Use `agent-run --project DIR` to choose a working directory or `--also DIR` to
grant write access to an additional project.

Codex can edit the selected projects and the workspace’s `docs` directory.
It can read the rest of the workspace and repositories. The active `dev-env`
checkout and workspace `npm-clis` directory are always read-only. Run ordinary
`codex` as the developer to edit either. Restricted sessions share the container’s
network and have a private view of the home, process, and runtime directories.
See the [launcher](scripts/container/agent-run.ts) and [volume configuration](.devcontainer/dev/compose.yml).

## Maintenance

- Keep shared configuration defaults in `.env.example` and local values in `.env`.
- The [Dockerfile](.devcontainer/dev/Dockerfile) installs Node and runs
  [install-tools.ts](scripts/container/install-tools.ts) to install workstation tools.
  Editor extensions and container features live in `devcontainer.json`.
- Keep dependency lockfiles in sync when updating versions, then rebuild the
  container to apply image or setup changes.

## Verification

For host verification, install the Node.js version pinned by `NODE_VERSION` in
[.env.example](.env.example), then run `npm ci` in this checkout. Opening the
devcontainer requires only the host tools listed under Setup. Container creation
installs the checkout’s packages in a separate volume at `$DEV_ENV_DIR/node_modules`.

Run `npm run check` for the full suite. Select checks by name, for example
`npm run check -- lint format-check types tests` for code checks or
`npm run check -- bootstrap mcp` for the KeePass and Workspace MCP drives.
Use `npm run check -- --list` to list checks. The runner reports every failed
check after the selected checks finish. Run `npm run format` to apply formatting
or `npm run discover` to list the active sources.

The full suite runs in CI on Linux ARM64 and requires network access, Docker, Git, Bash, curl,
Codex, Claude Code, the Python release in `.python-version` with the workstation’s Jira MCP package, uv and uvx.
Run `npm run check -- jira` to start the installed Jira server through Claude and Codex against a disposable local Jira endpoint. The `lifecycle` check installs disposable copies of Codex
and exercises its daemon under your user cache directory. To change this
location, set `CODEX_REPRO_ROOT` to a writable directory outside the system
temporary directory.
Integration evidence stays under `verifications/evidence/`.

To build the image alone, run `node verifications/scripts/build-image.ts docker`
or select `podman` for the native Linux ARM64 and AMD64 CI builds. The command prints the evidence
directory and removes its temporary image tag after inspection.

Before merging changes to the Dockerfile, its build arguments, or files it
copies, confirm both `Podman image build` CI jobs passed for the proposed change.
For changes to host mounts, container features, or post-create setup, verify the
affected behavior in a freshly rebuilt development container on the Mac.
Choose **Dev Containers: Rebuild Container** in VS Code. Open two Bash terminals
and run the following in each.

```sh
echo "$DBUS_SESSION_BUS_ADDRESS"
dbus-send --session --print-reply --dest=org.freedesktop.secrets \
  /org/freedesktop/secrets/collection/login org.freedesktop.DBus.Properties.Get \
  string:org.freedesktop.Secret.Collection string:Locked
```

Both terminals should print the same bus address and report `boolean false`.
