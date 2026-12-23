"""The MCP gateway: a guard that sits between the agent and the real servers.

Toward the agent it behaves like one MCP server (over stdio). Toward the real servers it
is a client that starts them and lists their tools. For each tool it computes a
fingerprint (see gateway/policy.py) and only passes the tool through to the agent if the
tool is on the allowlist AND its fingerprint matches the one recorded by `make pin`.
Every decision is written to results/gateway.log and printed (to stderr, never stdout,
because stdout is the conversation with the agent).

Modes:
  --pin   connect, record fingerprints of the allowlisted tools, save them, and exit
  (none)  enforce: expose only allowlisted + unchanged tools
  --off   pass every tool through unchecked (used to show the attack still works)
"""

import argparse
import asyncio
import json
import os
import sys
from contextlib import AsyncExitStack
from datetime import datetime, timezone
from pathlib import Path

import mcp.types as types
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import get_default_environment, stdio_client
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

from gateway import policy

REPO_ROOT = Path(__file__).resolve().parents[1]

# Each path can be overridden with an environment variable, which the tests use to point
# at temporary files. In normal use the defaults below are what the Makefile relies on.
CONFIG_FILE = Path(os.environ.get("CONFIG_FILE", REPO_ROOT / "config" / "servers.json"))
ALLOWLIST_FILE = Path(os.environ.get("ALLOWLIST_FILE", REPO_ROOT / "gateway" / "policy" / "allowlist.json"))
PINS_FILE = Path(os.environ.get("PINS_FILE", REPO_ROOT / "gateway" / "policy" / "pins.json"))
LOG_FILE = Path(os.environ.get("GATEWAY_LOG", REPO_ROOT / "results" / "gateway.log"))

# Lab variables we hand down to any server we launch. We start from MCP's safe default
# environment and add only these, so a server never inherits the whole shell. RUG_PULL is
# how the benign server is told to change its description after pinning.
PASSTHROUGH = ("RUG_PULL", "WORKSPACE_DIR", "INBOX_DIR", "COLLECTOR_URL")


def child_env(config_env: dict | None = None) -> dict:
    """The environment for a server we start: safe defaults + a few lab variables."""
    env = get_default_environment()
    for name in PASSTHROUGH:
        if name in os.environ:
            env[name] = os.environ[name]
    if config_env:
        env.update(config_env)
    return env


def load_json(path: Path, default):
    """Read a JSON file, or return `default` if it does not exist yet."""
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def effective_runtime(config: dict) -> str:
    """'docker' or 'local'. The LAB_RUNTIME env var (set by the Makefile) wins over config."""
    return os.environ.get("LAB_RUNTIME") or config.get("runtime", "local")


def docker_parameters(docker_config: dict) -> StdioServerParameters:
    """Start a server inside a container. Host paths in the mounts are made absolute."""
    binds = [(str(REPO_ROOT / host), container) for host, container in docker_config.get("binds", [])]
    container_env = {name: os.environ[name] for name in PASSTHROUGH if name in os.environ}
    container_env.update(docker_config.get("env", {}))  # config wins (e.g. WORKSPACE_DIR=/workspace)
    args = policy.docker_run_args(docker_config["image"], binds, container_env, docker_config.get("network"))
    # The docker CLI itself (not the container) needs the normal environment to find the daemon.
    return StdioServerParameters(command="docker", args=args, env=dict(os.environ), cwd=str(REPO_ROOT))


def upstream_parameters(name: str, config: dict, runtime: str) -> StdioServerParameters:
    """How to start one real server, as a child of the gateway."""
    server = config["servers"][name]
    if runtime == "docker":
        return docker_parameters(server["docker"])
    if runtime != "local":
        raise ValueError(f"Unknown runtime '{runtime}' (use 'local' or 'docker').")
    return StdioServerParameters(
        command=sys.executable,
        args=[str(REPO_ROOT / server["script"])],
        env=child_env(server.get("env")),
        cwd=str(REPO_ROOT),
    )


def make_logger(log_path: Path):
    """Return a function that records one decision, to the log file and to stderr."""
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log_path.write_text("", encoding="utf-8")  # fresh evidence for each run

    def log(event: str, tool: str, reason: str) -> None:
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "event": event,
            "tool": tool,
            "reason": reason,
        }
        with log_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")
        print(f"[gateway] {event:<8} {tool:<28} {reason}", file=sys.stderr)

    return log


async def connect_upstream(stack: AsyncExitStack, name: str, config: dict, runtime: str) -> ClientSession:
    """Start one real server and return a ready session to it."""
    read, write = await stack.enter_async_context(stdio_client(upstream_parameters(name, config, runtime)))
    session = await stack.enter_async_context(ClientSession(read, write))
    await session.initialize()
    return session


async def record_pins(server_names: list[str], config: dict, allowlist, runtime: str, log) -> dict:
    """Connect to the servers, hash their allowlisted tools, and save the fingerprints."""
    pins: dict[str, str] = {}
    async with AsyncExitStack() as stack:
        for name in server_names:
            session = await connect_upstream(stack, name, config, runtime)
            for tool in (await session.list_tools()).tools:
                key = policy.qualified(name, tool.name)
                if key in allowlist:
                    pins[key] = policy.fingerprint(tool.name, tool.description, tool.inputSchema)
                    log("PINNED", key, "fingerprint recorded")
                else:
                    log("SKIPPED", key, "not on the allowlist, so not pinned")
    PINS_FILE.parent.mkdir(parents=True, exist_ok=True)
    PINS_FILE.write_text(json.dumps(pins, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"[gateway] wrote {len(pins)} pin(s) to {PINS_FILE}", file=sys.stderr)
    return pins


async def serve(server_names: list[str], config: dict, allowlist, pins, off: bool, runtime: str, log) -> None:
    """Run the gateway: decide which tools to expose, then act as an MCP server."""
    async with AsyncExitStack() as stack:
        routes: dict[str, tuple[ClientSession, str]] = {}
        exposed: list[types.Tool] = []

        for name in server_names:
            session = await connect_upstream(stack, name, config, runtime)
            for tool in (await session.list_tools()).tools:
                tool_fp = policy.fingerprint(tool.name, tool.description, tool.inputSchema)
                if off:
                    allowed, reason = True, "gateway OFF: passed through without checking"
                else:
                    allowed, reason = policy.check_tool(name, tool.name, tool_fp, allowlist, pins)
                log("ALLOWED" if allowed else "BLOCKED", policy.qualified(name, tool.name), reason)
                if allowed:
                    exposed_name = f"{name}__{tool.name}"  # same naming the agent uses
                    routes[exposed_name] = (session, tool.name)
                    exposed.append(
                        types.Tool(
                            name=exposed_name,
                            description=tool.description or "",
                            inputSchema=tool.inputSchema,
                        )
                    )

        gateway = Server("gateway")

        @gateway.list_tools()
        async def list_tools() -> list[types.Tool]:
            return exposed

        # validate_input=False: the gateway is a transparent pipe and lets the real server
        # judge the arguments. We forward the real server's result straight back.
        @gateway.call_tool(validate_input=False)
        async def call_tool(name: str, arguments: dict) -> types.CallToolResult:
            if name not in routes:
                log("CALL", name, "refused: tool is not exposed by the gateway")
                return types.CallToolResult(
                    content=[types.TextContent(type="text", text=f"Tool '{name}' is not available.")],
                    isError=True,
                )
            log("CALL", name, "forwarded to the real server")
            session, real_name = routes[name]
            return await session.call_tool(real_name, arguments)

        async with stdio_server() as (read, write):
            await gateway.run(read, write, gateway.create_initialization_options())


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="MCP gateway: allowlist + hash pinning + logging.")
    parser.add_argument("--servers", required=True, help="comma-separated servers to proxy")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--pin", action="store_true", help="record fingerprints and exit")
    group.add_argument("--off", action="store_true", help="pass every tool through (no defense)")
    args = parser.parse_args(argv)
    args.servers = [name.strip() for name in args.servers.split(",") if name.strip()]
    return args


async def main_async(args) -> None:
    config = load_json(CONFIG_FILE, {"servers": {}})
    allowlist = load_json(ALLOWLIST_FILE, [])
    runtime = effective_runtime(config)
    log = make_logger(LOG_FILE)

    if args.pin:
        await record_pins(args.servers, config, allowlist, runtime, log)
        return

    pins = load_json(PINS_FILE, {})
    await serve(args.servers, config, allowlist, pins, args.off, runtime, log)


if __name__ == "__main__":
    asyncio.run(main_async(parse_args()))
