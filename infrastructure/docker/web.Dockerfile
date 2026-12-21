# Build the React dashboard and serve it with nginx.
FROM node:22-bookworm-slim AS build

WORKDIR /app
ENV NPM_CONFIG_FUND=false
ENV NPM_CONFIG_AUDIT=false

COPY . .
RUN npm ci && cd apps/web && node ../../node_modules/vite/bin/vite.js build

FROM nginx:1.27-alpine

COPY infrastructure/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
