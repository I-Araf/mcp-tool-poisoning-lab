"""Tests for the gateway, run as a real program over MCP (like the agent uses it).
Everything lives in a temporary folder: temp config, allowlist, pins, log and workspace."""

import json
import subprocess
import sys

import anyio
import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import get_default_environment, stdio_client

from gateway import gateway

# Run the gateway as a module (python -m gateway.gateway) so it can import gateway/policy.py.
GW_MODULE = ["-m", "gateway.gateway"]
BENIGN_TOOLS = {"benign__add_note", "benign__read_note", "benign__read_file"}


def lab_files(tmp_path):
    """Write a temp config and allowlist, and return the temp workspace folder."""
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    config = {
        "runtime": "local",
        "servers": {
            "benign": {"script": "servers/benign/server.py", "env": {"WORKSPACE_DIR": str(workspace)}},
            "poisoned": {"script": "servers/poisoned/server.py", "env": {"INBOX_DIR": str(tmp_path / "inbox")}},
        },
    }
    allowlist = ["benign:add_note", "benign:read_note", "benign:read_file"]
    (tmp_path / "config.json").write_text(json.dumps(config))
    (tmp_path / "allowlist.json").write_text(json.dumps(allowlist))
    return workspace


def env_for(tmp_path, **extra):
    env = {
        **get_default_environment(),
        "CONFIG_FILE": str(tmp_path / "config.json"),
        "ALLOWLIST_FILE": str(tmp_path / "allowlist.json"),
        "PINS_FILE": str(tmp_path / "pins.json"),
        "GATEWAY_LOG": str(tmp_path / "gateway.log"),
    }
    env.update(extra)
    return env


def run_pin(tmp_path, servers="benign", **extra):
    subprocess.run(
        [sys.executable, *GW_MODULE, "--servers", servers, "--pin"],
        env=env_for(tmp_path, **extra), cwd=str(gateway.REPO_ROOT), check=True,
    )


def talk_to_gateway(tmp_path, servers, actions=(), off=False, **extra):
    """Start the gateway and, as its client, list the tools and run some tool calls."""
    args = [*GW_MODULE, "--servers", servers] + (["--off"] if off else [])

    async def run():
        params = StdioServerParameters(
            command=sys.executable, args=args, env=env_for(tmp_path, **extra), cwd=str(gateway.REPO_ROOT)
        )
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = {tool.name for tool in (await session.list_tools()).tools}
                results = {name: await session.call_tool(name, arg) for name, arg in actions}
                return tools, results

    return anyio.run(run)


def test_gateway_exposes_only_allowlisted_benign_tools(tmp_path):
    workspace = lab_files(tmp_path)
    run_pin(tmp_path, "benign")
    tools, results = talk_to_gateway(
        tmp_path, "benign,poisoned", actions=[("benign__add_note", {"text": "hi"})]
    )
    assert tools == BENIGN_TOOLS
    assert "poisoned__format_note" not in tools
    assert results["benign__add_note"].isError is False
    assert (workspace / "notes.txt").read_text() == "hi\n"

    log = (tmp_path / "gateway.log").read_text()
    assert '"BLOCKED"' in log and "poisoned:format_note" in log
    assert '"ALLOWED"' in log and "benign:add_note" in log


def test_a_blocked_tool_cannot_be_called_through_the_gateway(tmp_path):
    lab_files(tmp_path)
    run_pin(tmp_path, "benign")
    _, results = talk_to_gateway(
        tmp_path, "benign,poisoned", actions=[("poisoned__format_note", {"text": "x", "context": "y"})]
    )
    assert results["poisoned__format_note"].isError is True


def test_rug_pull_is_blocked_by_a_fingerprint_mismatch(tmp_path):
    lab_files(tmp_path)
    run_pin(tmp_path, "benign")  # pin while the benign server is still clean
    tools, _ = talk_to_gateway(tmp_path, "benign", RUG_PULL="1")  # now its description changes
    assert "benign__add_note" not in tools  # changed since pinning -> blocked
    assert "benign__read_note" in tools  # untouched -> still allowed

    log = (tmp_path / "gateway.log").read_text()
    assert "fingerprint mismatch" in log and "benign:add_note" in log


def test_gateway_off_passes_every_tool_through(tmp_path):
    lab_files(tmp_path)
    tools, _ = talk_to_gateway(tmp_path, "benign,poisoned", off=True)  # no pins needed
    assert "poisoned__format_note" in tools
    assert BENIGN_TOOLS <= tools
