# Frontend image for the self-hosted E2B dashboard (local-credentials auth fork).
# Single-stage bun build. NEXT_PUBLIC_* are inlined at build time, so the API
# URLs are baked here; server-only secrets (AUTH_SECRET, AUTH_BACKEND_JWT_SECRET,
# LOCAL_CREDENTIALS_FILE, ...) are read at runtime and only need placeholders to
# satisfy the prebuild env check.
FROM oven/bun:1

WORKDIR /app

# Baked into the client/server bundles at build time.
ARG NEXT_PUBLIC_INFRA_API_URL
ARG NEXT_PUBLIC_DASHBOARD_API_URL
ARG NEXT_PUBLIC_E2B_DOMAIN

ENV NEXT_PUBLIC_INFRA_API_URL=$NEXT_PUBLIC_INFRA_API_URL \
    NEXT_PUBLIC_DASHBOARD_API_URL=$NEXT_PUBLIC_DASHBOARD_API_URL \
    NEXT_PUBLIC_E2B_DOMAIN=$NEXT_PUBLIC_E2B_DOMAIN \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    # Placeholders so `prebuild` (scripts:check-app-env) passes; real values
    # are injected at runtime by the Nomad job env.
    AUTH_SECRET=build-time-placeholder \
    AUTH_BACKEND_JWT_SECRET=build-time-placeholder \
    LOCAL_CREDENTIALS_FILE=/tmp/credentials.build.json

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

RUN echo '{"users":[]}' > /tmp/credentials.build.json && bun run build

ENV PORT=3000
EXPOSE 3000

CMD ["bunx", "next", "start"]
