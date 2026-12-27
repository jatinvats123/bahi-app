# Bahi on an always-on server: the web app, the job worker and the Swytchcode CLI in one image.
# Everything that must survive a restart lives on two volumes: /data (Swytchcode credentials,
# sign-in, call history, run history) and Postgres.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Dev tools and the build cache are not needed to run; dropping them here keeps the image small.
RUN npm run build && rm -rf .next/cache && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini && rm -rf /var/lib/apt/lists/*
# Windows checkouts mark folders read-only, hence the chmod further down.
# Version-2 policies need 2.28 or newer.
RUN npm install -g swytchcode@2.28.5 --no-audit --no-fund
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 SWYTCHCODE_NO_TELEMETRY=1 HOME=/data/home
WORKDIR /app
COPY --from=build --chown=node:node /app ./
COPY docker/entrypoint.sh /usr/local/bin/bahi-entrypoint
RUN sed -i 's/\r$//' /usr/local/bin/bahi-entrypoint && chmod 755 /usr/local/bin/bahi-entrypoint \
  && chmod -R u+w /app/.swytchcode /app/policies \
  && mkdir -p /data/home /data/bahi && rm -rf /app/data && ln -s /data/bahi /app/data && chown -R node:node /data /app/.swytchcode /app/policies
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:3000/api/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["tini", "--", "bahi-entrypoint"]
CMD ["npm", "start"]
