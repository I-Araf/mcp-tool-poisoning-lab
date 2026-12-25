"""The lab's local web UI (Phase 9). Start it with:  make ui   (then open the printed URL)

Pages:  /  (home)   /lab   /results   /about    (also as /index.html, /lab.html, ...)
API:    GET  /api/results          the real numbers from results/ (for the dashboard)
        GET  /api/lab/actions      the three fixed lab actions
        POST /api/lab/run/<name>   start one of them: attack, defend or scan
        GET  /api/lab/job          live output and outcome of the current/last run
        GET  /api/lab/status       is Ollama running? is a command running?

Safety:
- The server listens on 127.0.0.1 only, so no other computer can open it.
- The Lab can only start the three actions in lab_runner.ACTIONS. No text from the browser
  ever becomes part of a command.
- A POST must carry the header "X-Lab-Request: 1". A browser only lets a page from another
  website send such a header after asking our server first (a CORS "preflight"), and we never
  say yes. So a random website you visit cannot press the Lab buttons for you.
- Only the Host names "127.0.0.1" and "localhost" are accepted (stops DNS-rebinding tricks).
- Every page is sent with a Content-Security-Policy that lets the browser load files from this
  server only: no internet fonts, scripts or images, even by mistake.

VS Code "Go Live" also works: it serves ui/static/ on port 5500 and passes /api/... on to this
server (see .vscode/settings.json in the README). The pages use relative links for that reason.
"""

import argparse
import os
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from agent.agent import OLLAMA_URL
from ui import lab_runner, results_data

STATIC_DIR = Path(__file__).resolve().parent / "static"
HOST = "127.0.0.1"
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; img-src 'self' data:; object-src 'none'; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)

runner = lab_runner.LabRunner()


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    runner.stop()  # never leave a lab command running after the UI stops


# docs_url=None etc.: no auto-generated API pages; this UI has only the routes below.
app = FastAPI(title="MCP Tool Poisoning Lab", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"  # always show the newest results
    return response


# ---------- Pages ----------


@app.get("/", include_in_schema=False)
def home_page():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/lab", include_in_schema=False)
def lab_page():
    return FileResponse(STATIC_DIR / "lab.html")


@app.get("/results", include_in_schema=False)
def results_page():
    return FileResponse(STATIC_DIR / "results.html")


@app.get("/about", include_in_schema=False)
def about_page():
    return FileResponse(STATIC_DIR / "about.html")


# ---------- Data for the dashboard ----------


@app.get("/api/results")
def get_results():
    return results_data.dashboard()


# ---------- The Lab: three fixed actions ----------


@app.get("/api/lab/actions")
def get_actions():
    return [
        {"id": a.id, "label": a.label, "command": " ".join(a.command), "what": a.what}
        for a in lab_runner.ACTIONS.values()
    ]


@app.post("/api/lab/run/{action_id}", status_code=202)
async def run_action(action_id: str, request: Request):
    # The body and query string are never read: the action name is the only input.
    if request.headers.get("x-lab-request") != "1":
        raise HTTPException(403, "Missing the X-Lab-Request header. Use the buttons on the Lab page.")
    if action_id not in lab_runner.ACTIONS:
        raise HTTPException(404, f"Unknown action. Allowed: {', '.join(lab_runner.ACTIONS)}.")
    if runner.busy:
        raise HTTPException(409, "Another lab command is still running. Wait for it to finish.")
    runner.start(action_id)
    return runner.state()


@app.get("/api/lab/job")
def get_job():
    return runner.state()


def ollama_running() -> bool:
    """Ask the local Ollama app for its version. OLLAMA_URL is fixed to 127.0.0.1."""
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/version", timeout=1):
            return True
    except OSError:
        return False


@app.get("/api/lab/status")
def get_status():
    return {
        "ollama": ollama_running(),
        "busy": runner.busy,
        "runtime": os.environ.get("LAB_RUNTIME", "local"),
    }


# The page files themselves (index.html, lab.html, css/, js/). Mounted last, so the
# /api/... routes above always win.
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")


# ---------- Start the server ----------


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description="Start the lab's local web UI.")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)
    print(f"\n  Web UI: http://{HOST}:{args.port}\n"
          f"  Only this computer can open it. Press Ctrl+C to stop.\n", flush=True)
    uvicorn.run(app, host=HOST, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
