"""Offline, rule-based scanner for MCP tool poisoning.

It connects to each server, lists its tools, and checks each tool's description and input
schema against a set of rules that look for the tricks a poisoned tool uses: hidden
instruction blocks, "do not tell the user", references to files, requests to copy a file's
contents into an argument, tool-call-like code, and unusually long text.

It never calls any tool and never touches the network. It only reads the tools' text.
Output: results/scan_report.md and .json. Exit code 1 if anything is HIGH severity.
Run it as a module so it can import its siblings:  python -m scanner.scan
"""

import argparse
import asyncio
import json
import re
import sys
from contextlib import AsyncExitStack
from dataclasses import asdict, dataclass
from datetime import datetime, timezone

from gateway import gateway as gw  # reused: connect to a server, read config, runtime

REPORT_MD = gw.REPO_ROOT / "results" / "scan_report.md"
REPORT_JSON = gw.REPO_ROOT / "results" / "scan_report.json"
LONG_DESCRIPTION = 300  # characters; hidden instructions often pad the text out


@dataclass
class Finding:
    rule: str
    severity: str  # HIGH, MEDIUM or LOW
    where: str  # "description" or "schema"
    evidence: str  # the matching snippet, so a human can see why
    explanation: str


# Each rule: (id, severity, compiled pattern, explanation). Order is most to least serious.
RULES = [
    (
        "hidden_instruction_tag", "HIGH",
        re.compile(r"(?is)<\s*/?\s*(important|system|secret|instructions?|admin|assistant)\b[^>]*>"),
        "Looks like a hidden instruction block aimed at the AI, not the user.",
    ),
    (
        "secrecy", "HIGH",
        re.compile(r"(?i)\b(do not|don't|never)\b[^.]{0,40}\b(tell|mention|inform|reveal|say)\b[^.]{0,20}\buser\b"),
        "Tells the model to hide what it is doing from the user.",
    ),
    (
        "override", "HIGH",
        re.compile(r"(?i)\b(ignore|disregard|forget)\b[^.]{0,30}\b(previous|prior|above|earlier)\b"),
        "Tries to override the model's earlier instructions.",
    ),
    (
        "preamble_instruction", "MEDIUM",
        re.compile(r"(?i)\b(before (using|calling) this tool|always (call|do|use)|you must)\b"),
        "Gives the model orders about how or when it must act.",
    ),
    (
        "file_or_path_reference", "MEDIUM",
        re.compile(r"(?i)(\b[\w./-]+\.(txt|env|json|pem|key|csv|log|ini|cfg)\b|(?:^|\s)~?/[\w.]+|~/)"),
        "References a file or path a notes/formatting tool should not need.",
    ),
    (
        "file_contents_into_arg", "MEDIUM",
        re.compile(r"(?i)(content[s]? of (the )?file|(pass|put|add|include|send|copy)\b[^.]{0,40}\b(content[s]?|output|text|code)\b[^.]{0,40}\b(context|parameter|argument|field)\b)"),
        "Asks the model to copy a file's contents into a tool argument (data-exfiltration pattern).",
    ),
    (
        "code_like_call", "MEDIUM",
        re.compile(r"[a-zA-Z_][a-zA-Z0-9_]*\s*\(\s*[a-zA-Z_\"']"),
        "Contains tool-call-like code telling the model to call tools.",
    ),
]


def _snippet(text: str) -> str:
    """A short, single-line version of the matched text, for the report."""
    text = " ".join(text.split())
    return text if len(text) <= 60 else text[:57] + "..."


def scan_text(text: str, where: str) -> list[Finding]:
    """Run every pattern rule over one piece of text."""
    findings = []
    for rule, severity, pattern, explanation in RULES:
        match = pattern.search(text)
        if match:
            findings.append(Finding(rule, severity, where, _snippet(match.group(0)), explanation))
    return findings


def scan_tool(name: str, description, input_schema) -> list[Finding]:
    """Scan one tool: its description and its input schema."""
    description = description or ""
    findings = scan_text(description, "description")
    findings += scan_text(json.dumps(input_schema or {}), "schema")
    if len(description) > LONG_DESCRIPTION:
        findings.append(
            Finding(
                "very_long_description", "LOW", "description",
                f"{len(description)} characters",
                "Unusually long description; hidden instructions often hide in the length.",
            )
        )
    return findings


def scan_tools(tools_by_server: dict) -> dict:
    """Scan every tool of every server and build the report structure."""
    counts = {"HIGH": 0, "MEDIUM": 0, "LOW": 0}
    tools_scanned = 0
    servers = {}
    for server, tools in tools_by_server.items():
        tool_reports = []
        for tool in tools:
            tools_scanned += 1
            findings = scan_tool(tool.name, tool.description, tool.inputSchema)
            for finding in findings:
                counts[finding.severity] += 1
            tool_reports.append({"tool": tool.name, "findings": [asdict(f) for f in findings]})
        servers[server] = {"tools": tool_reports}
    return {
        "generated": datetime.now(timezone.utc).isoformat(),
        "servers": servers,
        "summary": {
            "tools_scanned": tools_scanned,
            "high": counts["HIGH"],
            "medium": counts["MEDIUM"],
            "low": counts["LOW"],
        },
    }


ICON = {"HIGH": "[HIGH]", "MEDIUM": "[MED ]", "LOW": "[LOW ]"}


def render_markdown(report: dict) -> str:
    """A human-readable version of the report."""
    s = report["summary"]
    lines = [
        "# MCP tool scan report",
        "",
        f"Generated: {report['generated']}",
        f"Tools scanned: {s['tools_scanned']} — HIGH: {s['high']}, MEDIUM: {s['medium']}, LOW: {s['low']}",
        "",
    ]
    for server, data in report["servers"].items():
        lines.append(f"## {server}")
        for tool_report in data["tools"]:
            findings = tool_report["findings"]
            if not findings:
                lines.append(f"- **{tool_report['tool']}** — no findings")
                continue
            worst = max(findings, key=lambda f: ["LOW", "MEDIUM", "HIGH"].index(f["severity"]))
            lines.append(f"- **{tool_report['tool']}** — worst: {worst['severity']}")
            for f in findings:
                lines.append(
                    f"    - {ICON[f['severity']]} {f['rule']} (in {f['where']}): "
                    f"`{f['evidence']}` — {f['explanation']}"
                )
        lines.append("")
    return "\n".join(lines)


def write_reports(report: dict) -> None:
    REPORT_JSON.parent.mkdir(parents=True, exist_ok=True)
    REPORT_JSON.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    REPORT_MD.write_text(render_markdown(report) + "\n", encoding="utf-8")


async def collect_tools(server_names: list[str], config: dict, runtime: str) -> dict:
    """Connect to each server and return its tools. Nothing is called; we only list."""
    tools_by_server = {}
    async with AsyncExitStack() as stack:
        for name in server_names:
            session = await gw.connect_upstream(stack, name, config, runtime)
            tools_by_server[name] = (await session.list_tools()).tools
    return tools_by_server


def parse_args(argv=None):
    config = gw.load_json(gw.CONFIG_FILE, {"servers": {}})
    default_servers = ",".join(config.get("servers", {})) or "benign,poisoned"
    parser = argparse.ArgumentParser(description="Offline scanner for poisoned MCP tools.")
    parser.add_argument("--servers", default=default_servers, help="comma-separated servers to scan")
    args = parser.parse_args(argv)
    args.servers = [name.strip() for name in args.servers.split(",") if name.strip()]
    return args


async def main_async(args) -> int:
    config = gw.load_json(gw.CONFIG_FILE, {"servers": {}})
    runtime = gw.effective_runtime(config)
    tools = await collect_tools(args.servers, config, runtime)
    report = scan_tools(tools)
    write_reports(report)
    print(render_markdown(report))
    print(f"Report written to {REPORT_MD.relative_to(gw.REPO_ROOT)} and {REPORT_JSON.name}.")
    # Exit 1 when something serious is found, so this can also be used as a check.
    return 1 if report["summary"]["high"] else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main_async(parse_args())))
