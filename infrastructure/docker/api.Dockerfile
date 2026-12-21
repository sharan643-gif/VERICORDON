# Image for the VeriCordon API and MCP gateway (same code, different command).
# TypeScript is run through tsx, so the image includes the workspace devDependencies.
FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV NPM_CONFIG_FUND=false
ENV NPM_CONFIG_AUDIT=false

COPY . .

RUN npm ci

EXPOSE 4000 4010

# Override with "node --import tsx apps/gateway/src/server.ts" for the gateway service.
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]
