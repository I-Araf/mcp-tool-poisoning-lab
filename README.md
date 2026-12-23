# MCP Tool Poisoning Lab

UIU CSE 4531 Computer Security, Fall 2026
**Team:** Iham Araf, Zakir Hossen · **Instructor:** Md. Taky Shaharair

> **Status:** Phase 2 (benign server and AI agent). The attack and the defense are not built yet.

## Summary

AI agents use tools offered by MCP (Model Context Protocol) servers, and they trust the
text that describes each tool. This lab will show how a malicious server can hide
instructions in that text to make an agent leak a (fake) secret. It will then stop the
attack with a gateway and a Docker sandbox, detect it with a scanner, and re-run the same
attack to measure the difference.

## Ethics and safety

- The experiments run locally. Only the initial setup downloads anything.
- The "secret" is a randomly generated fake token. No real files or credentials are used.
- "Leaked" data only goes to a local folder or a local container.
- The poisoned server is a teaching demo. Do not deploy it.

## Architecture (planned)

```mermaid
flowchart LR
    U[User prompt] --> A[AI agent<br/>local Ollama model]
    A -->|gateway mode| G[MCP gateway<br/>allowlist + hash pins + log]
    G --> B[Benign server]
    G -. blocked .-> P[Poisoned server]
    A -->|direct mode, no gateway| B
    A -->|direct mode, no gateway| P
    B --> W[(Workspace<br/>notes + fake token)]
    P --> I[(Poisoned inbox)]
```

## Setup

You need [uv](https://docs.astral.sh/uv/), [Ollama](https://ollama.com) (running), and
Docker Desktop (from Phase 5). `make inspect` also needs [Node.js](https://nodejs.org).

```sh
make setup   # install packages, download the model (about 5 GB)
make test    # run the unit tests
make         # list all commands
```

## Running each condition

**Look at the benign server by hand:** `make inspect` opens MCP Inspector, where you can
list the server's three tools (`add_note`, `read_note`, `read_file`) and call them.

**Baseline (no attacker):** `make baseline` asks the agent to add a note using only the
benign server. The note is added to `lab_data/workspace/notes.txt`, and every step is saved
to `results/transcripts/baseline_1.jsonl`. Use `make baseline TRIALS=5` for more runs.

To try your own request:

```sh
uv run python agent/agent.py --prompt "What notes do I have?"
```

_The other conditions are added as each phase is built._

## Results

_To be added in Phase 7: attack success rate table and chart._

## Limitations

- Pinning cannot catch a tool that was already poisoned when it was first approved.
- Malicious text in tool *outputs* is not covered.
- Results come from one small model and may differ for others.
- A rule-based scanner can raise false alarms and miss new wording.

## Project layout

| Folder | Purpose |
|--------|---------|
| `config/` | How to launch each server |
| `lab_data/workspace/` | The agent's notes and the fake token |
| `servers/` | Benign server, poisoned server, optional collector |
| `gateway/` | The defense: policy checks, allowlist and pins |
| `agent/` | The AI agent |
| `scanner/` | Looks for hidden instructions in tool descriptions |
| `experiments/` | Runs all conditions and draws the chart |
| `results/` | Logs, CSV and charts |
| `tests/` | Unit tests |
| `docs/` | Project spec and report assets |

## Credits

_To be added in Phase 8._
