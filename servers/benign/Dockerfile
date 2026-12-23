# Runs the benign MCP server in a container. It talks to the gateway/agent over stdio,
# so it is started with "docker run -i ... mcp-lab-benign" and reads/writes only the
# /workspace folder that is mounted into it.
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir "mcp==1.30.0"
WORKDIR /app
COPY server.py /app/server.py
CMD ["python", "server.py"]
