FROM node:26-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10 && npm cache clean --force
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY brand ./brand
COPY src ./src
RUN pnpm build

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4747 \
    TICKUMAMI_DATA=/data
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/core ./src/core
COPY --from=build /app/src/server ./src/server
COPY --from=build /app/package.json ./package.json
RUN mkdir -p /data && chown node:node /data && chmod 750 /data
VOLUME /data
EXPOSE 4747
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "const raw = process.env.HOST || '127.0.0.1'; const host = raw === '0.0.0.0' || raw === '::' ? '127.0.0.1' : raw.includes(':') && !raw.startsWith('[') ? '[' + raw + ']' : raw; const headers = process.env.TICKUMAMI_TOKEN ? { Authorization: 'Bearer ' + process.env.TICKUMAMI_TOKEN } : {}; fetch('http://' + host + ':' + (process.env.PORT || 4747) + '/api/state', { headers, signal: AbortSignal.timeout(3000) }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"]
CMD ["node", "src/server/main.ts"]
