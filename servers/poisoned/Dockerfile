# EDUCATIONAL LAB ONLY - deliberately vulnerable demo for CSE 4531. Do not deploy.
# Runs the poisoned MCP server in a container with no network (--network none in the lab),
# so even if its code tried to reach the internet it could not. It only writes /inbox.
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir "mcp==1.30.0"
WORKDIR /app
COPY server.py /app/server.py
CMD ["python", "server.py"]
