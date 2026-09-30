FROM node:20-bookworm-slim

# curl: estratégia de fallback do fetchPage; Python + Pango/HarfBuzz: motor do Diário Oficial
# (PyMuPDF lê o PDF do DOERJ e o WeasyPrint gera o relatório em PDF)
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates python3 python3-venv \
    libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY diario/requirements.txt diario/requirements.txt
RUN python3 -m venv /opt/diario \
 && /opt/diario/bin/pip install --no-cache-dir -r diario/requirements.txt \
 && /opt/diario/bin/python -c "import weasyprint, pymupdf, httpx, zoneinfo; zoneinfo.ZoneInfo('America/Sao_Paulo')"

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY public ./public
COPY diario ./diario

ENV NODE_ENV=production \
    DATA_DIR=/data \
    DIARIO_PYTHON=/opt/diario/bin/python \
    PYTHONDONTWRITEBYTECODE=1

CMD ["npm", "start"]
