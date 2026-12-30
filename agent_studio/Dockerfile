FROM debian:trixie-slim

ARG BUILD_VERSION=dev
ARG BUILD_ARCH
ARG BUILD_REVISION=local
LABEL io.hass.type="addon" io.hass.arch="${BUILD_ARCH}" io.hass.version="${BUILD_VERSION}" \
    io.hass.name="Agent Studio" \
    io.hass.description="Unofficial T3 Code workspace for HA-MCP" \
    org.opencontainers.image.source="https://github.com/julienld/ha-agent-studio" \
    org.opencontainers.image.version="${BUILD_VERSION}" \
    org.opencontainers.image.revision="${BUILD_REVISION}" \
    org.opencontainers.image.title="Agent Studio" \
    org.opencontainers.image.description="Unofficial T3 Code workspace for Home Assistant OS with an optional HA-MCP connector"

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates curl git jq libatomic1 nginx procps python3 ripgrep unzip util-linux xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --no-create-home --home-dir /data/home --shell /bin/bash studio \
    && useradd --system --no-create-home --shell /usr/sbin/nologin relay

COPY t3-release.json /opt/studio/
RUN set -eu; \
    case "$(dpkg --print-architecture)" in amd64) arch=x64 ;; arm64) arch=arm64 ;; *) exit 1 ;; esac; \
    version="$(jq -er .version /opt/studio/t3-release.json)"; \
    checksum="$(jq -er --arg arch "$arch" '.sha256[$arch]' /opt/studio/t3-release.json)"; \
    curl -fsSL --retry 4 --proto '=https' --proto-redir '=https' \
        "https://github.com/pingdotgg/t3code/releases/download/v${version}/t3-${version}-linux-${arch}.tar.gz" -o /tmp/t3.tar.gz; \
    echo "$checksum  /tmp/t3.tar.gz" | sha256sum --check --strict -; \
    mkdir /opt/t3; tar --no-same-owner -xzf /tmp/t3.tar.gz -C /opt/t3 --strip-components=1; \
    rm /tmp/t3.tar.gz; ln -s /opt/t3/t3 /usr/local/bin/t3; \
    t3 --version | grep -F "$version"

WORKDIR /opt/studio
COPY ingress ./ingress
COPY NOTICES.txt ./
COPY configure.py relay.py start.py ./
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD curl -fsS -o /dev/null http://127.0.0.1:3773/.well-known/t3/environment || exit 1
ENTRYPOINT ["python3", "-I", "-u", "/opt/studio/start.py"]
