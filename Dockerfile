# OnTheFly 3.0: one image with the web app (built by Node) and the FastAPI server.
#
#   docker build -t onthefly:3.0.0 .
#   docker run -d -p 8080:8080 -v onthefly-data:/data \
#     --cap-drop ALL --security-opt no-new-privileges --init onthefly:3.0.0
#
# or simply: docker compose up -d   (then open http://localhost:8080)
#
# The container needs no extra privileges: it runs as an unprivileged user on port 8080, with every
# Linux capability dropped (see docker-compose.yml).
#
# Network: the server itself must reach the JensenLab tagger, STRING and Flame (TAGGER_URL, STRING_URL,
# FLAME_URL), but the document converters (LibreOffice, Ghostscript, RapidOCR) never need the
# network. As both run in this one container, they cannot be cut off from the network separately; on a
# public server, restrict the container's outbound traffic (host firewall / egress proxy) to those three
# hosts, so a malicious document cannot make a converter call out anywhere else.

# ---------------------------------------------------------------------------
# Stage 1: build the React front end (output: /src/frontend/dist)
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS frontend

# Path the app is served under, e.g. /onthefly/ to deploy at example.com/onthefly instead of the
# domain root. Baked into the built JS/HTML (asset and API paths), so changing it means rebuilding the
# image; see docker-compose.yml's ONTHEFLY_BASE_PATH, which sets this automatically.
ARG BASE_PATH=/

WORKDIR /src/frontend

# Install dependencies first so this layer is cached until the lock file changes.
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

# Shown as "Latest Update" on the About page (ISO 8601; the image has no git history to take it from), e.g.
# docker build --build-arg LATEST_UPDATE="$(git log -1 --format=%cI)" . — when empty, the build time is used.
ARG LATEST_UPDATE=
COPY frontend/ ./
RUN VITE_BASE_PATH="$BASE_PATH" ONTHEFLY_UPDATED="$LATEST_UPDATE" npm run build


# ---------------------------------------------------------------------------
# Stage 2: Python runtime with the document converters
# ---------------------------------------------------------------------------
FROM python:3.12-slim-bookworm AS runtime

LABEL org.opencontainers.image.title="OnTheFly" \
      org.opencontainers.image.version="3.0.0" \
      org.opencontainers.image.description="Biomedical named-entity recognition in documents; gene lists go to Flame 3.0 for functional enrichment" \
      org.opencontainers.image.source="https://github.com/PavlopoulosLab/OnTheFly" \
      org.opencontainers.image.licenses="GPL-3.0-only"

# Converters (the server reports which ones it finds in /api/config):
#   LibreOffice  .doc .docx .odt .rtf -> PDF (Writer only: spreadsheets .xls .xlsx .ods are read in
#                Python with python-calamine and need no LibreOffice)
#   Ghostscript  .ps .eps -> PDF
#   OCR          images and scanned PDFs: RapidOCR with PaddleOCR's PP-OCRv6 models, a Python dependency
#                (backend/pyproject.toml); OpenCV needs libgl1 and libglib2.0-0.
# The fonts give LibreOffice metric-compatible replacements for common Office fonts.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
        libreoffice-writer \
        ghostscript \
        libgl1 \
        libglib2.0-0 \
        fonts-dejavu \
        fonts-liberation \
 && rm -rf /var/lib/apt/lists/*

# uv pinned to the release that wrote backend/uv.lock (lock format revision 5).
COPY --from=ghcr.io/astral-sh/uv:0.12.23 /uv /bin/uv

# Use the image's Python 3.12 (not a Debian python3 pulled in by a package), never download one,
# copy files into the venv instead of hard-linking, and precompile bytecode for a faster start.
ENV UV_PYTHON=/usr/local/bin/python3.12 \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app/backend

# Dependencies first (cached until pyproject.toml or uv.lock changes), then the package itself.
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY backend/ ./
RUN uv sync --frozen --no-dev
# Download the OCR models (about 30 MB) now, so the running container never fetches them.
RUN uv run --frozen --no-dev python -m onthefly.ocr --download

COPY --from=frontend /src/frontend/dist /app/frontend/dist
COPY LICENSE /app/LICENSE
# The 13 bundled example files, offered in the app (Examples menu, Help page, /api/examples).
COPY examples/ /app/examples/

# Unprivileged user. It needs a writable home: LibreOffice keeps its profile there.
# /data holds uploaded and converted documents (mounted as a volume by docker-compose.yml).
RUN useradd --create-home --home-dir /home/onthefly --shell /usr/sbin/nologin --uid 10001 onthefly \
 && mkdir -p /data \
 && chown onthefly:onthefly /data

ENV PATH="/app/backend/.venv/bin:${PATH}" \
    HOME=/home/onthefly \
    ONTHEFLY_STATIC_DIR=/app/frontend/dist \
    ONTHEFLY_STORAGE_DIR=/data \
    ONTHEFLY_EXAMPLES_DIR=/app/examples \
    MALLOC_ARENA_MAX=2 \
    FORWARDED_ALLOW_IPS="127.0.0.1"

USER onthefly

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import urllib.request, sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=4).status == 200 else 1)"]

# --proxy-headers: honour X-Forwarded-Proto/-For from the reverse proxy in front of the container, but only
# from the addresses in FORWARDED_ALLOW_IPS (read by uvicorn). Set it to the proxy's address or Docker
# network (docker-compose.yml); trusting every address ("*") would let clients choose the address that the
# per-client limits count.
CMD ["uvicorn", "onthefly.main:app", "--host", "0.0.0.0", "--port", "8080", "--proxy-headers"]
