FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 CASHMERE_CLOUD=1 PORT=8080
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir --only-binary=:all: -r requirements.txt
COPY backend/ backend/
COPY shared/geography.json shared/geography.json
COPY docs/ docs/
USER 10001:10001
EXPOSE 8080
CMD ["sh", "-c", "exec python -m uvicorn core.asgi:application --app-dir backend --host 0.0.0.0 --port \"${PORT}\" --no-proxy-headers --no-access-log"]
