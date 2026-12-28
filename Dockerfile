FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends curl tzdata && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /bin/sh appuser

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=appuser:appuser app ./app
RUN install -d -o appuser -g appuser -m 0700 /backups /backups-offsite

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD if [ "$FOOTBO_BACKUP_SERVICE" = 1 ]; then python -m app.ops.backup health; else curl -f http://localhost:8000/health; fi

CMD ["sh", "-c", "if [ \"$FOOTBO_BACKUP_SERVICE\" = 1 ]; then exec python -m app.ops.backup run; fi; exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 10 --no-access-log"]
