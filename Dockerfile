FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS base
WORKDIR /srv/evolv

FROM base AS workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/widgets/package.json packages/widgets/package.json

FROM workspace AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY apps/admin apps/admin
COPY apps/embed apps/embed
COPY packages packages
COPY scripts/build.ts scripts/build.ts
RUN pnpm run build

FROM workspace AS dependencies
RUN pnpm install --prod --frozen-lockfile

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=dependencies /srv/evolv/node_modules ./node_modules
COPY package.json ./
COPY apps/api apps/api
COPY apps/production.ts apps/production.ts
COPY apps/admin/index.html apps/admin/favicon.svg apps/admin/style.css apps/admin/serve.ts apps/admin/
COPY --from=build /srv/evolv/dist/admin.js ./dist/admin.js
COPY --from=build /srv/evolv/dist/embed ./dist/embed
COPY packages/sdk/src/contracts.ts packages/sdk/src/contracts.ts
COPY packages/sdk/package.json packages/sdk/package.json
COPY scripts/production-setup.ts scripts/participant-data.ts scripts/
COPY db db
USER node
EXPOSE 3000
CMD ["node", "apps/production.ts"]
