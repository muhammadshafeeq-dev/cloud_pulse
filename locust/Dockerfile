FROM python:3.12-slim

RUN groupadd -r locust && useradd -r -g locust -d /home/locust -m -s /bin/bash locust

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY locustfile.py controller.py ./

RUN chown -R locust:locust /app
USER locust

ENV PYTHONUNBUFFERED=1 \
    LOCUST_PORT=8089 \
    LOAD_TEST_TARGET_HOST=http://frontend:80

HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8089/health')" || exit 1

EXPOSE 8089

CMD ["python", "controller.py"]
