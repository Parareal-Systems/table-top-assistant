# Two small images from one file. Neither holds a campaign: those are mounted.
#
#   play      loads the bundles in /bundles, and writes saves next to them.
#             People speak through the Parley at TTA_PARLEY_URL, and players
#             have new pictures painted by the ComfyUI at TTA_COMFY_URL.
#   create    the workshop, and the "campaign" command. Works in /app/content
#             and packs into /app/content/bundles. Missing pictures are painted
#             by the ComfyUI at TTA_COMFY_URL, voices are heard through the
#             Parley at TTA_PARLEY_URL.
#
# Both do without either, and either can be connected in the app as well.
#
# compose.yaml starts them with the right mounts.

FROM alpine:3.25 AS base
RUN apk add --no-cache nodejs tini && adduser -D -u 1000 tta
WORKDIR /app

FROM base AS packages
RUN apk add --no-cache npm
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
COPY packages/browser/package.json packages/browser/

FROM packages AS web
RUN npm ci --no-audit --no-fund
COPY packages packages
RUN npm run build && rm -f packages/web/dist/assets/*.map

FROM packages AS server
RUN npm ci --omit=dev --no-audit --no-fund -w @tta/server

FROM base AS app
# ghcr.io puts the image beside the repository it came from
LABEL org.opencontainers.image.source=https://github.com/Parareal-Systems/table-top-assistant
COPY package.json LICENSE THIRD_PARTY_NOTICES.md ./
COPY --from=server /app/node_modules node_modules
COPY packages/engine packages/engine
COPY packages/server packages/server
COPY --from=web /app/packages/web/dist packages/web/dist
# anybody may write here, so it runs as whoever owns the mounted folder
RUN mkdir /data && chmod 777 /data
ENV NODE_ENV=production TTA_CONTAINER=1 TTA_HOST=0.0.0.0 TTA_PORT=8800 TTA_DATA_DIR=/data
USER tta
EXPOSE 8800
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -q -O /dev/null http://127.0.0.1:$TTA_PORT/api/health
ENTRYPOINT ["tini", "--"]
CMD ["node", "packages/server/src/main.ts"]

FROM app AS create
USER root
COPY scripts/campaign.ts scripts/
COPY content/template template
RUN printf '#!/bin/sh\nexec node /app/scripts/campaign.ts "$@"\n' > /usr/local/bin/campaign && chmod +x /usr/local/bin/campaign && mkdir -p content/bundles && chmod -R 777 content
USER tta
LABEL org.opencontainers.image.title="Table Top Assistant: create" org.opencontainers.image.description="The workshop: make maps, people, quests and rules, and pack them into a campaign"
ENV TTA_ONLY=create TTA_PARLEY_ENABLED=auto

FROM app AS play
USER root
RUN mkdir /bundles && chmod 777 /bundles
USER tta
LABEL org.opencontainers.image.title="Table Top Assistant: play" org.opencontainers.image.description="The table: play the campaigns in a folder, alone or with friends"
ENV TTA_ONLY=play TTA_BUNDLES_DIR=/bundles
