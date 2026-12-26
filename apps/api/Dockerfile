FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY prisma ./prisma
RUN npx prisma generate

COPY src ./src

EXPOSE 8080
ENV NODE_ENV=production

CMD ["node", "--import", "tsx", "src/server.ts"]
