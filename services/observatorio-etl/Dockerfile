# ETL del Observatorio Territorial de Galápagos.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TZ=America/Guayaquil

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY observatorio_etl ./observatorio_etl
COPY scripts ./scripts

# Corre como root igual que api y worker: el NAS montado por SMB se escribe con
# los permisos del montaje del host, no con los de un usuario del contenedor.
# El worker procesa la cola de cargas y recalcula los derivados.
CMD ["python", "-m", "observatorio_etl", "worker"]
