"""The gateway's decision logic, kept as small pure functions.

There is no MCP or Docker in this file, so every rule here can be unit-tested on its own.
A "fingerprint" is a short, repeatable hash of everything the model reads about a tool
(its name, its description, and its input schema). If any of that text changes, the
fingerprint changes, and the gateway notices.
"""

import hashlib
import json


def fingerprint(name: str, description: str | None, input_schema: dict | None) -> str:
    """A SHA-256 hash of the tool's visible text. Same text in -> same hash out.

    We hash the schema too, because a hidden instruction can also be smuggled into a
    parameter's description. Sorting the keys makes the hash independent of ordering.
    """
    canonical = json.dumps(
        {
            "name": name,
            "description": description or "",
            "inputSchema": input_schema or {},
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def qualified(server: str, tool: str) -> str:
    """The name used in the allowlist and pins file, e.g. "benign:add_note"."""
    return f"{server}:{tool}"


def is_allowed(server: str, tool: str, allowlist) -> bool:
    return qualified(server, tool) in allowlist


def check_tool(server: str, tool: str, tool_fingerprint: str, allowlist, pins) -> tuple[bool, str]:
    """Decide whether to expose one tool. Returns (allowed, human-readable reason).

    A tool is shown to the model only if it is both on the allowlist and unchanged since
    it was pinned. Everything else is blocked, with a reason we can log and explain.
    """
    key = qualified(server, tool)
    if key not in allowlist:
        return False, "not on the allowlist"
    if key not in pins:
        return False, "no pin recorded (run: make pin)"
    if pins[key] != tool_fingerprint:
        return False, "fingerprint mismatch: description changed since pinning (possible rug pull)"
    return True, "on the allowlist and matches the pinned fingerprint"
