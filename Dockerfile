FROM node:26-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:26-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY src ./src
COPY package.json ./
RUN mkdir /data && chown node /data
ENV HOST=0.0.0.0 TICKUMAMI_DATA=/data
VOLUME /data
EXPOSE 4747
USER node
CMD ["node", "src/server/main.ts"]
