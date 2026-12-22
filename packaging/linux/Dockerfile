FROM node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 build-essential cmake pkg-config libx11-dev libxkbfile-dev libsecret-1-dev \
    libgtk-3-0 libnss3 libasound2 libgbm1 xvfb xauth squashfs-tools file binutils \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_OPTIONS=--max-old-space-size=4096
WORKDIR /work/source
