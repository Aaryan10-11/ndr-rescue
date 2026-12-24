# Step 1: build the web pages.
FROM node:24-alpine AS pages
WORKDIR /app
COPY package.json package-lock.json vite.config.ts ./
RUN npm ci
COPY web ./web
RUN npm run build

# Step 2: the Python app with those pages.
FROM python:3.14-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=pages /app/pages ./pages
COPY app ./app
USER nobody
EXPOSE 3000
# "exec" lets the app itself receive the stop signal, so it finishes open requests.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-3000} --no-access-log"]
