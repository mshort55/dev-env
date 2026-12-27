# Ubuntu 24.04 LTS
# Ubuntu 24.04 image checked 2026-11-30.
FROM docker.io/library/ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b

ARG ATUIN_VERSION
ARG BUF_VERSION
ARG CONTAINER_UID
ARG CONTAINER_USER
ARG DOCKER_COMPOSE_VERSION
ARG GINKGO_VERSION
ARG GOPLS_VERSION
ARG GO_VERSION
ARG GRPCURL_VERSION
ARG HCP_VERSION
ARG JQ_VERSION
ARG KIND_VERSION
ARG KUSTOMIZE_VERSION
ARG NODE_VERSION
ARG OPENSHIFT_VERSION
ARG RUST_VERSION
ARG UV_VERSION
ARG YQ_VERSION
ARG ZELLIJ_VERSION

ARG WORKSPACE_DIR_NAME

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=en_US.UTF-8 \
    LC_ALL=en_US.UTF-8 \
    PATH="/usr/local/go/bin:$HOME/.local/bin:$PATH"

# Base system package installations, package upgrades.
# HTTP to Ubuntu mirrors times out on some networks; the base image has no
# CA store, so bootstrap ca-certificates over HTTPS with verify disabled once,
# then continue with normal verified apt.
RUN sed -i 's|http://|https://|g' /etc/apt/sources.list.d/ubuntu.sources && \
    apt-get -o Acquire::https::Verify-Peer=false -o Acquire::https::Verify-Host=false update && \
    apt-get -o Acquire::https::Verify-Peer=false -o Acquire::https::Verify-Host=false install -y --no-install-recommends ca-certificates && \
    apt-get update && \
    apt-get -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" upgrade && \
    apt-get install -y --no-install-recommends \
    apache2-utils \
    bash-completion \
    bubblewrap \
    build-essential \
    curl \
    dbus-x11 \
    gettext \
    git \
    gnome-keyring \
    gnupg \
    iputils-ping \
    less \
    libasound2t64 \
    libgbm1 \
    locales \
    make \
    nano \
    net-tools \
    openssh-client \
    poppler-utils \
    python3-pip \
    python3-venv \
    sqlite3 \
    sudo \
    tree \
    ubuntu-standard \
    unzip \
    vim \
    xz-utils \
    xxd && \
    sed -i -e 's/# en_US.UTF-8 UTF-8/en_US.UTF-8 UTF-8/' /etc/locale.gen && \
    locale-gen en_US.UTF-8 && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

COPY --chmod=0644 .devcontainer/dev/10-github.conf /etc/ssh/ssh_config.d/10-github.conf

# Install the runtime before invoking repository-owned TypeScript.
RUN case "$(dpkg --print-architecture)" in \
        amd64) node_arch=x64 ;; \
        arm64) node_arch=arm64 ;; \
        *) echo "Unsupported Node architecture" >&2; exit 1 ;; \
    esac && \
    curl -fsSL --retry 3 "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz" -o /tmp/node.tar.xz && \
    tar -xJf /tmp/node.tar.xz --strip-components=1 -C /usr/local && \
    rm /tmp/node.tar.xz && test "$(node --version)" = "v${NODE_VERSION}"

COPY --chmod=0644 scripts/container/install-tools.ts /usr/local/lib/dev-env/install-tools.ts
RUN node /usr/local/lib/dev-env/install-tools.ts system

# Ubuntu 24.04 reserves UID 1000, the usual first Linux desktop user.
RUN if [ "${CONTAINER_UID}" = 1000 ] && [ "$(id -u ubuntu 2>/dev/null)" = 1000 ]; then \
        userdel -r ubuntu; \
    fi && \
    useradd -m -s /bin/bash -u "${CONTAINER_UID}" "${CONTAINER_USER}" && \
    echo "${CONTAINER_USER} ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers

RUN chmod 0755 /usr/local/lib/dev-env && \
    useradd --system --create-home --user-group --shell /usr/sbin/nologin agent && \
    chmod 0700 /home/agent && \
    ln -s /usr/local/lib/dev-env/agent-run.ts /usr/local/bin/agent-run

USER ${CONTAINER_USER}

# Verify native release assets before installing more tools with them.
RUN test "$(id -u)" = "${CONTAINER_UID}" && \
    docker-compose version && go version && gh --version && \
    oc version --client && kubectl version --client && \
    yq --version && jq --version && kind version && kustomize version && \
    grpcurl -version && buf --version && aws --version && \
    atuin --version && zellij --version

ENV PATH="/home/${CONTAINER_USER}/.local/share/dev-env/jira-venv/bin:/home/${CONTAINER_USER}/.cargo/bin:$PATH"

RUN node /usr/local/lib/dev-env/install-tools.ts user

# Noninteractive podman exec commands do not source the shell profile.
ENV PATH="/home/${CONTAINER_USER}/.local/bin:/home/${CONTAINER_USER}/go/bin:$PATH"

COPY --chmod=0755 scripts/container/agent-run.ts /usr/local/lib/dev-env/agent-run.ts
COPY --chmod=0644 scripts/setup/setup-codex.ts /usr/local/lib/dev-env/setup-codex.ts

WORKDIR /${WORKSPACE_DIR_NAME}

CMD ["/bin/bash"]
