# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS frontend-build
WORKDIR /src
COPY package.json package-lock.json vite.config.js ./
COPY frontend ./frontend
RUN npm ci \
    && npm run build

FROM ghcr.io/astral-sh/uv:0.11.8 AS uv-bin

FROM python:3.12.13-slim-bookworm AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONHASHSEED=0 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    TZ=UTC \
    SOIL_MODE=public_demo \
    SOIL_SPA_DIST_DIR=/app/static \
    PATH="/app/backend/.venv/bin:${PATH}"

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app --shell /usr/sbin/nologin app

COPY --from=uv-bin /uv /uvx /bin/
WORKDIR /app
COPY analysis_engine ./analysis_engine
COPY backend ./backend
WORKDIR /app/backend
RUN uv sync --frozen --no-dev --no-editable

COPY --from=frontend-build /src/dist /app/static
RUN chown -R app:app /app
USER app

# --forwarded-allow-ips '*' is safe ONLY while the published port is bound to host
# 127.0.0.1:8010 and Caddy alone can reach it. Caddy must discard untrusted inbound
# X-Forwarded-For and set the actual peer IP. Never expose this port to the public.
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn soil_health.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --proxy-headers --forwarded-allow-ips '*'"]
