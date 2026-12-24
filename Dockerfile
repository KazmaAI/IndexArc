# --- Stage 1: Build Phase ---
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS builder
WORKDIR /app

# Copy dependency manifests
COPY package.json package-lock.json* ./

# Install all dependencies (including devDependencies for build tools) from
# the lockfile — the `|| npm install` fallback masked lockfile drift and
# silently resolved semver ranges instead (non-reproducible builds).
RUN npm ci --ignore-scripts

# Copy source code files (.dockerignore keeps vault data/secrets out)
COPY . .

# Build the frontend (Vite static files) and bundle the server (esbuild)
# The Rust toolchain comes from rustup, so the image is built with the
# compiler pinned in rust-toolchain.toml (the same one CI uses), not with
# whatever version the Alpine package happens to be. musl links statically by
# default, which cannot produce the shared library a Node addon is.
RUN apk add --no-cache rustup build-base \
 && rustup-init -y --profile minimal --default-toolchain none
ENV PATH="/root/.cargo/bin:${PATH}" RUSTFLAGS="-C target-feature=-crt-static"
RUN npm run build:native
RUN npm run build

# --- Stage 2: Production Runtime ---
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS runner
WORKDIR /app
ENV NODE_ENV=production

# Copy built artifacts, lockfile, and the bilingual dictionaries the server
# loads (previously missing — every dictionary engine silently loaded as null
# inside the container).
COPY --from=builder /app/package.json /app/package-lock.json* ./
COPY --from=builder /app/dist ./dist
# Audit 9.2: sourcemaps never ship in the hosted image.
RUN find dist -name '*.map' -delete
COPY --from=builder /app/dictionaries ./dictionaries
COPY --from=builder /app/shared ./shared

# Install production-only dependencies from the lockfile, drop npm cache
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# Don't run as root; pre-create the vault dir with node ownership (bind/named
# volumes inherit this on first mount). Only the data folder is writable by
# the runtime user: the application code stays owned by root.
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

# Expose port 3000 (KazVault defaults)
EXPOSE 3000

# Set portable environment directories. VOLUME keeps vault data across
# container recreation (without it, a recreated container lost the vault).
ENV INDEXARC_ROOT=/app/data
ENV INDEXARC_DIST_DIR=/app/dist
VOLUME /app/data

# Run node directly — npm as PID 1 does not forward SIGTERM, so `docker stop`
# never gracefully shut the server down (and skipped its exit-time flushes).
# Healthy means the app answers, not merely that the port is open.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/ping',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.cjs"]
