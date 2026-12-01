# =============================================
# CURIEL - Backend (Node 24 + Express + Prisma)
# =============================================
# Desplegado en EasyPanel: ruta de build = backend_legacy
# (la carpeta es backend_legacy, NO "backend" ni la raiz del repo)

FROM node:24-slim AS prisma-build
WORKDIR /build
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package*.json ./
RUN npm ci
COPY prisma.config.js ./
COPY prisma ./prisma
RUN npm exec -- prisma generate

FROM node:24-slim
WORKDIR /app

# ---- Dependencias del sistema ----
# Chromium (Puppeteer) para imprimir los PDF. Word se genera en Node.
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    curl \
    fonts-liberation \
    libnss3 \
    libfreetype6 \
    libharfbuzz0b \
    ca-certificates \
    postgresql-client \
    && rm -rf /var/lib/apt/lists/*

# Puppeteer usa el Chromium del sistema (no descarga su propio binario)
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

# Directorios de runtime (reportes PDF y uploads temporales).
# Se crean aquí para que el usuario node pueda escribir en ellos.
RUN mkdir -p /app/storage/reports /app/uploads \
    && chown -R node:node /app

# ---- Capa 1: dependencias (cacheable) ----
# Si package*.json no cambian, Docker reutiliza esta capa sin re-descargar.
COPY package*.json ./
RUN npm ci --omit=dev

# ---- Capa 2: codigo fuente ----
# .dockerignore evita copiar node_modules (Windows) y .env al contenedor.
COPY --chown=node:node . .

# No se instala el ejecutable de migraciones de Prisma en producción.
COPY --from=prisma-build --chown=node:node /build/node_modules/.prisma ./node_modules/.prisma

ENV NODE_ENV=production
ENV PORT=4000

# Ejecutar como usuario no-root (mejora de seguridad)
USER node

EXPOSE 4000

# Healthcheck: EasyPanel marca el servicio "healthy" cuando responde.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD ["sh", "-c", "curl -sf http://127.0.0.1:${PORT}/api/v1/health > /dev/null 2>&1 || exit 1"]

# El servidor no arranca si la migración o el seed fallan.
CMD ["sh", "-c", "node scripts/migrate-all.js && node scripts/seed-auth.js && exec node src/server.js"]
