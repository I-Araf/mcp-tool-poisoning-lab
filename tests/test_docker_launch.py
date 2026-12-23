"""Tests for building the 'docker run' launch commands. These check the command we would
run; they do not need Docker to be installed or running."""

import json

import pytest

from agent import agent
from gateway import gateway, policy


def test_docker_run_args_has_hardening_mounts_and_env():
    args = policy.docker_run_args(
        "img",
        binds=[("/abs/ws", "/workspace")],
        env={"WORKSPACE_DIR": "/workspace", "RUG_PULL": "1"},
        network="none",
    )
    assert args[:6] == ["run", "-i", "--rm", "--read-only", "--tmpfs", "/tmp"]
    assert args[args.index("--network") + 1] == "none"
    assert args[args.index("-v") + 1] == "/abs/ws:/workspace"
    assert "RUG_PULL=1" in args and "WORKSPACE_DIR=/workspace" in args
    assert args[-1] == "img"  # the image name comes last


def test_agent_builds_a_docker_command_for_a_server():
    config = json.loads(agent.CONFIG_FILE.read_text())
    params = agent.server_parameters("benign", config, runtime="docker")
    assert params.command == "docker" and params.args[0] == "run"
    assert "mcp-lab-benign" in params.args
    mount = params.args[params.args.index("-v") + 1]  # absolute host path into the container
    assert mount.endswith(":/workspace") and mount.startswith(str(agent.REPO_ROOT))
    assert "WORKSPACE_DIR=/workspace" in params.args


def test_gateway_builds_a_docker_command_and_passes_rug_pull(monkeypatch):
    monkeypatch.setenv("RUG_PULL", "1")
    config = json.loads((gateway.REPO_ROOT / "config" / "servers.json").read_text())
    params = gateway.upstream_parameters("benign", config, runtime="docker")
    assert params.command == "docker" and "mcp-lab-benign" in params.args
    assert "RUG_PULL=1" in params.args  # the dynamic rug-pull flag reaches the container
    assert "WORKSPACE_DIR=/workspace" in params.args


def test_unknown_runtime_is_rejected():
    config = json.loads(agent.CONFIG_FILE.read_text())
    with pytest.raises(ValueError, match="Unknown runtime"):
        agent.server_parameters("benign", config, runtime="sideways")


def test_lab_runtime_env_overrides_the_config(monkeypatch):
    monkeypatch.delenv("LAB_RUNTIME", raising=False)
    assert gateway.effective_runtime({"runtime": "local"}) == "local"
    monkeypatch.setenv("LAB_RUNTIME", "docker")
    assert gateway.effective_runtime({"runtime": "local"}) == "docker"
