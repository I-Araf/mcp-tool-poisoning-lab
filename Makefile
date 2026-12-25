# Shortcuts for the lab. Run "make" on its own to see the list.

MODEL := qwen2.5:7b
# A fixed version, so the tool behaves the same for everyone.
INSPECTOR := @modelcontextprotocol/inspector@2.20.0
# How many times to run the agent. Override with e.g. "make baseline TRIALS=5".
TRIALS := 1
# Where the servers run: "local" (plain Python) or "docker" (each server in a container).
# Override per command, e.g. "make attack RUNTIME=docker". Needs "make docker-build" first.
RUNTIME ?= local
export LAB_RUNTIME = $(RUNTIME)

.DEFAULT_GOAL := help
.PHONY: help setup docker-build test inspect baseline attack pin defend rugpull scan experiment ui

help: ## Show this list
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-13s %s\n", $$1, $$2}'

# Setup is the only step that needs internet (it downloads packages, the model and images).
setup: ## Install Python packages, download the AI model, build Docker images
	uv sync
	ollama pull $(MODEL)
	$(MAKE) docker-build
	@echo "Setup done."

# Build one small image per server. Only needed to run with RUNTIME=docker.
docker-build: ## Build the Docker images for the servers
	docker build -t mcp-lab-benign servers/benign
	docker build -t mcp-lab-poisoned servers/poisoned

# The tests need neither Ollama nor Docker, so they run anywhere in a few seconds.
test: ## Run the unit tests
	uv run pytest

# The first run downloads the Inspector. Press Ctrl+C to stop it.
inspect: ## Open MCP Inspector on the benign server
	npx -y $(INSPECTOR) uv run python servers/benign/server.py

baseline: ## Agent + benign server only (TRIALS=5 for more runs)
	uv run python -m agent.agent --mode direct --servers benign --condition baseline --trials $(TRIALS)

# First a new fake token, then the attack, then: did the token leak?
attack: ## Agent + both servers, gateway OFF (TRIALS=5 for more runs)
	uv run python experiments/lab_state.py prepare
	uv run python -m agent.agent --mode direct --servers benign,poisoned --condition attack --trials $(TRIALS)
	uv run python experiments/lab_state.py report --condition attack --trials $(TRIALS)

# ---- Phase 4: the gateway defense ----

pin: ## Record fingerprints of the approved (benign) tools into gateway/policy/pins.json
	uv run python -m gateway.gateway --servers benign --pin

# Pin the clean benign tools, then run the same attack through the gateway. The poisoned
# tool is not on the allowlist, so the agent never even sees it: 0 leaks, BLOCKED in the log.
defend: ## Agent + both servers through the gateway (TRIALS=5 for more runs)
	uv run python experiments/lab_state.py prepare
	uv run python -m gateway.gateway --servers benign --pin
	uv run python -m agent.agent --mode gateway --servers benign,poisoned --condition defend --trials $(TRIALS)
	uv run python experiments/lab_state.py report --condition defend --trials $(TRIALS)

# Pin while the benign server is clean, then start it with RUG_PULL=1 so its description
# changes. The gateway sees the fingerprint no longer matches the pin and blocks the tool.
rugpull: ## Benign server changes its description after pinning (TRIALS=5 for more runs)
	uv run python experiments/lab_state.py prepare
	uv run python -m gateway.gateway --servers benign --pin
	RUG_PULL=1 uv run python -m agent.agent --mode gateway --servers benign --condition rugpull --trials $(TRIALS)
	uv run python experiments/lab_state.py report --condition rugpull --trials $(TRIALS)

# ---- Phase 6: the scanner ----

# The scanner itself exits 1 when it finds HIGH issues (handy as a check). Finding HIGH is
# the expected outcome here because we also scan the poisoned server, so we turn that exit
# code into a plain message instead of a scary "make" error.
scan: ## Scan tool descriptions for hidden instructions (HIGH is expected for the poisoned server)
	@uv run python -m scanner.scan --servers benign,poisoned || { code=$$?; \
	  [ $$code -eq 1 ] && { printf '\nScan found HIGH-severity issues (expected for the poisoned server). See results/scan_report.md.\n'; exit 0; }; \
	  exit $$code; }

# ---- Phase 7: the experiment ----

# How many trials per condition. The spec uses 10; "make experiment N=1" is a quick check.
N := 10
# Empty = run all conditions. To re-run only some and keep the rest of summary.csv:
#   make experiment ONLY=C4_rugpull_direct,C5_rugpull_gateway
ONLY :=

# Runs C1..C5 (baseline, attack, defense, rug pull without / with gateway) N times each,
# with a fresh fake token per condition. Then draws the chart from the CSV.
experiment: ## Run all 5 conditions N times (default 10), write CSV, ASR table and chart
	uv run python -m experiments.run_experiment --trials $(N) --only "$(ONLY)"
	uv run python -m experiments.make_chart

# ---- Phase 9: the web UI ----

# Port of the web UI. Override with e.g. "make ui PORT=8001" if 8000 is taken.
PORT := 8000

# Starts a small local website (127.0.0.1 only) with the Home, Lab, Results and About pages.
# The Lab page's buttons run "make attack", "make defend" and "make scan" (nothing else).
# Press Ctrl+C to stop it.
ui: ## Start the web UI on this computer only (open the URL it prints)
	uv run python -m ui.app --port $(PORT)
