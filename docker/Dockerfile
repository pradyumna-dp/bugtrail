# Build it from the root of the repository: docker build -f docker/Dockerfile -t bugtrail .

# Everything is JavaScript, so one build fits every kind of processor.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /source
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter "bugtrail-docker^..." run build
# The same packages in the same versions, without what only building needs.
RUN rm -rf node_modules */node_modules */*/node_modules packages/*/src packages/*/test \
  && CI=true pnpm install --frozen-lockfile --offline --prod --filter "bugtrail-docker..." \
  && rm -rf examples scripts site \
  && mkdir /data

FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/pradyumna-dp/bugtrail" \
  org.opencontainers.image.description="Self-hosted error tracking" \
  org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production PORT=8080 PATH="/app/docker/node_modules/.bin:$PATH"
WORKDIR /app/docker
COPY --from=build /source /app
# For those who use a SQLite file: BUGTRAIL_DATABASE_URL=sqlite:/data/bugtrail.db
COPY --from=build --chown=node:node /data /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/livez`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "node_modules/bugtrail-runtime-node/dist/bin.js"]
