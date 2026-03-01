###################
# BASE
###################
FROM node:20-alpine AS base

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable && corepack prepare pnpm@10.29.2 --activate

WORKDIR /app

###################
# DEPS
###################
FROM base AS deps

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

###################
# DEVELOPMENT
###################
FROM deps AS development

ENV NODE_ENV=development

COPY . .
RUN pnpm exec prisma generate

EXPOSE 3000
CMD ["pnpm", "run", "start:dev"]

###################
# BUILD
###################
FROM deps AS build

ENV NODE_ENV=production

COPY . .
RUN pnpm exec prisma generate
RUN pnpm run build
RUN pnpm prune --prod

###################
# PRODUCTION
###################
FROM base AS production

ENV NODE_ENV=production

WORKDIR /app

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./prisma.config.ts

EXPOSE 3000

CMD ["sh", "-c", "pnpm exec prisma migrate deploy && node dist/src/main.js"]
