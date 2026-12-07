# SPDX-License-Identifier: AGPL-3.0-or-later
# The API server: one bundled file plus its migrations, on a slim Node image.
# Build from the repo root: docker build -f apps/server/Dockerfile .

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable 2>/dev/null || npm i -g pnpm@10
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
# The lockfile names patched dependencies: their patch files must be there for a frozen install.
COPY patches ./patches
COPY packages ./packages
COPY apps/server ./apps/server
RUN npx pnpm@10 install --frozen-lockfile --filter @ulgen/server... \
 && npx pnpm@10 --filter @ulgen/server build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/apps/server/migrations ./migrations
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "dist/index.js"]
