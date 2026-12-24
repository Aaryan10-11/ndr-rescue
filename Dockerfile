FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY src ./src
USER node
EXPOSE 3000
# Node runs directly, not through npm, so it receives the stop signal and finishes open requests.
CMD ["node", "--import", "tsx", "src/main.ts"]
