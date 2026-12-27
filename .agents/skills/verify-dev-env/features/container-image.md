# Container image

The dev container image installs its toolchain while it builds. Verification builds that image from the versions in `.env.example`, records the image id, and removes the temporary tag. It does not start the container named `dev`.

## Sub-features

- `image-build` builds `.devcontainer/dev/Dockerfile` with the Dockerfile build args taken from `.env.example`.
- `image-tag` uses `dev-env:verify-<run-id-prefix>-<uuid>` and leaves `dev-env:latest` untouched.
- `image-remove` deletes the verify tag after the image id is recorded.

## How to get to it (user POV)

- Open the repo in VS Code and choose Reopen in Container. That builds `.devcontainer/dev/Dockerfile` and starts the service named `dev`. Verification does not use this entry point.
- From the repo root, `node verifications/scripts/build-image.ts docker` performs the build without starting a container. `npm run verify` runs it after the bootstrap checks.

## Driving it with verify-dev-env

Preconditions:

- Install the Node version pinned in `.env.example`. Image-only verification runs independently of the bootstrap fixture.
- `.env.example` is the only env file the build reads. `.env` is not passed to the engine.
- Docker is available inside the development container. CI explicitly selects Podman for native Linux ARM64 and AMD64 builds.
- The build needs network access. It downloads the packages and CLIs named in the Dockerfile.

- **Build.** From the repo root, run `node verifications/scripts/build-image.ts docker`. Use `podman` in place of `docker` to reproduce the CI image job. The file is `.devcontainer/dev/Dockerfile`, the context is the repo root, and the tag is `dev-env:verify-<run-id-prefix>-<uuid>`. Read `container-image/build-args.txt` for the values the driver passed from `.env.example` for the Dockerfile’s declared arguments.
- **Proof.** Check the selected engine in `container-image/build.env` and its version in `container-image/engine-version.txt`. Exit code `0`. `container-image/build.exit` is `0`. `container-image/image-id.txt` contains one image id. `container-image/side-effects.txt` contains `container_started=no`, `latest_tag_used=no`, `env_file=.env.example`, and `image_removed=yes`. `podman images` or `docker images` no longer lists `dev-env:verify-<run-id-prefix>-<uuid>`. No container named `dev` was created by this command.

## Gotchas

- `podman compose build` and `docker compose build` load `.env` when that file exists and tag the image `dev-env:latest`. This check does not call compose.
- `HOST_*` values in `.env.example` are volume paths. They are not build args. Do not source `.env.example`; several of those lines interpolate `${HOME}`.
- Run on a native ARM64 or AMD64 engine. The Dockerfile verifies the requested user ID and runs each architecture-specific tool during the build.
- `scripts/container/post-create.ts` is not run, so npm CLIs, the Jira MCP package, and `workspace-mcp` are outside this proof.
- The build log can be large. Keep `container-image/build.log` with the evidence. The driver removes its temporary image tag and retains the build log.
