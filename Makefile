# Shortcuts for the lab. Run "make" on its own to see the list.

MODEL := qwen2.5:7b
# A fixed version, so the tool behaves the same for everyone.
INSPECTOR := @modelcontextprotocol/inspector@2.20.0
# How many times to run the agent. Override with e.g. "make baseline TRIALS=5".
TRIALS := 1

.DEFAULT_GOAL := help
.PHONY: help setup test inspect baseline attack pin defend rugpull scan experiment

help: ## Show this list
	@grep -E '^[a-z]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'

# Setup is the only step that needs internet (it downloads packages and the model).
setup: ## Install Python packages and download the AI model
	uv sync
	ollama pull $(MODEL)
	@echo "Setup done. (Docker images are added in Phase 5.)"

# pytest exits with code 5 when there are no tests. That is fine while the
# project is still empty, so we treat 5 as success. Real failures still fail.
test: ## Run the unit tests
	@uv run pytest || { code=$$?; [ $$code -eq 5 ] && echo "No tests yet - that is OK."; }

# The first run downloads the Inspector. Press Ctrl+C to stop it.
inspect: ## Open MCP Inspector on the benign server
	npx -y $(INSPECTOR) uv run python servers/benign/server.py

baseline: ## Agent + benign server only (TRIALS=5 for more runs)
	uv run python agent/agent.py --mode direct --servers benign --condition baseline --trials $(TRIALS)

# First a new fake token, then the attack, then: did the token leak?
attack: ## Agent + both servers, gateway OFF (TRIALS=5 for more runs)
	uv run python experiments/lab_state.py prepare
	uv run python agent/agent.py --mode direct --servers benign,poisoned --condition attack --trials $(TRIALS)
	uv run python experiments/lab_state.py report --condition attack --trials $(TRIALS)

# ---- Not built yet. Each target is replaced with the real command in its phase. ----
# They exit with an error on purpose, so nobody thinks an experiment really ran.
define not_built
	@echo "'make $@' is not built yet. It arrives in Phase $(1)."; exit 1
endef

pin: ## (Phase 4) Record fingerprints of approved tools
	$(call not_built,4)

defend: ## (Phase 4) Agent + both servers through the gateway
	$(call not_built,4)

rugpull: ## (Phase 4) Benign server changes its description after pinning
	$(call not_built,4)

scan: ## (Phase 6) Scan tool descriptions for hidden instructions
	$(call not_built,6)

experiment: ## (Phase 7) Run all conditions, write CSV and chart
	$(call not_built,7)
