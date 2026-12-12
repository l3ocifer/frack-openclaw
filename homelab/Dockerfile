# Added to the digest-verified release Dockerfile by homelab/image/prepare-release.sh.
# This stage requires the OpenClaw build and runtime stages above it.
FROM openclaw-runtime AS homelab
USER root

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl wget tini \
      jq ripgrep git \
      postgresql-client \
      python3 python3-pip \
      gnupg lsb-release \
 && rm -rf /var/lib/apt/lists/*

# kubectl matched to current K3s cluster
ARG KUBECTL_VERSION=v1.34.0
RUN curl -fsSL "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/amd64/kubectl" \
      -o /usr/local/bin/kubectl \
 && echo 'cfda68cba5848bc3b6c6135ae2f20ba2c78de20059f68789c090166d6abc3e2cc  /usr/local/bin/kubectl' | sha256sum -c - \
 && chmod +x /usr/local/bin/kubectl

# Bitwarden CLI (`bw`) for the credential-lookup skill — talks to
# Vaultwarden (https://warden.leopaska.xyz). Persistent agent creds
# come in via SealedSecrets → envFrom; `bw` is here for ad-hoc lookups.
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
ARG BW_VERSION=2026.4.1
RUN ARCH="$(dpkg --print-architecture)" \
 && case "$ARCH" in \
      amd64) BW_ARCH=linux; BW_SHA=eb450c053216d4f83861f2a8dc1221dee3a0dd7becf460839e974efc8aedba99 ;; \
      arm64) BW_ARCH=linux-arm64; BW_SHA=a63e8433b87c1ed3fd7c13e1ad929a5d10e78b25052d7922d6f85746fbdc5470 ;; \
      *) echo "unsupported arch: $ARCH" >&2; exit 1 ;; \
    esac \
 && curl -fsSL "https://github.com/bitwarden/clients/releases/download/cli-v${BW_VERSION}/bw-oss-${BW_ARCH}-${BW_VERSION}.zip" \
        -o /tmp/bw.zip \
 && echo "$BW_SHA  /tmp/bw.zip" | sha256sum -c - \
 && unzip -q /tmp/bw.zip -d /usr/local/bin \
 && chmod +x /usr/local/bin/bw \
 && rm -f /tmp/bw.zip

# gh CLI for the github skill
RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# Stripe CLI (read-only ops via API key but the CLI is convenient)
RUN curl -fsSL https://github.com/stripe/stripe-cli/releases/download/v1.21.8/stripe_1.21.8_linux_x86_64.tar.gz \
      -o /tmp/stripe.tar.gz \
 && echo '143b3eb202731d9ffdd510350596ab668d006f440720e746cbaeb8bfa578678a  /tmp/stripe.tar.gz' | sha256sum -c - \
 && tar -xzf /tmp/stripe.tar.gz -C /usr/local/bin stripe \
 && rm /tmp/stripe.tar.gz

# The upstream runtime already includes docs/reference/templates, the release's
# workspace template source. Keep the gateway and migration container's paths.
WORKDIR /opt
RUN test -s /app/docs/reference/templates/AGENTS.md \
 && mv /app /opt/openclaw \
 && ln -s /opt/openclaw /app \
 && mkdir -p /root/.openclaw/workspace /root/.openclaw/skills /data

RUN --network=none --mount=type=bind,source=homelab-release-validation/openclaw.json,target=/tmp/openclaw.json \
    OPENCLAW_CONFIG_PATH=/tmp/openclaw.json OPENCLAW_STATE_DIR=/tmp/openclaw-validation \
    node /opt/openclaw/openclaw.mjs config validate

WORKDIR /opt/openclaw
EXPOSE 18789
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://localhost:18789/healthz || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/opt/openclaw/openclaw.mjs", "gateway", "--bind", "lan", "--port", "18789", "--allow-unconfigured"]
