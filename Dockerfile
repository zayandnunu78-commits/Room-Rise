# Room Rise web game: build with Vite, then serve the static dist/ folder.
FROM node:22-alpine AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 CI=true
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM pierrezemb/gostatic
COPY --from=build /app/dist/ /srv/http/
CMD ["-port","8080","-https-promote", "-enable-logging"]
