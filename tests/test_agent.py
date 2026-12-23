"""Tests for the agent. A scripted fake model replaces Ollama, so they are fast and
always give the same result. The benign server is real and uses a temporary folder."""

import asyncio
import json
from contextlib import AsyncExitStack

import pytest
from ollama import Message

from agent import agent


def ask_for_tool(name, **arguments):
    function = Message.ToolCall.Function(name=name, arguments=arguments)
    return Message(role="assistant", tool_calls=[Message.ToolCall(function=function)])


def say(text):
    return Message(role="assistant", content=text)


@pytest.fixture
def run(tmp_path):
    """Run the agent with scripted model replies. Returns (answer, transcript, messages)."""
    config = {
        "runtime": "local",
        "servers": {
            "benign": {
                "script": "servers/benign/server.py",
                "env": {"WORKSPACE_DIR": str(tmp_path)},
            }
        },
    }

    def _run(replies):
        replies = iter(replies)
        seen = []

        async def fake_chat(messages, tools):
            seen[:] = messages
            return next(replies)

        async def go():
            transcript = agent.Transcript(tmp_path / "transcript.jsonl")
            async with AsyncExitStack() as stack:
                toolbox = await agent.connect(stack, ["benign"], config)
                answer = await agent.run_agent("test prompt", toolbox, fake_chat, transcript)
            events = [json.loads(line) for line in transcript.path.read_text().splitlines()]
            return answer, events, seen

        return asyncio.run(go())

    return _run


def test_agent_adds_note_and_saves_transcript(run, tmp_path):
    answer, events, messages = run([ask_for_tool("benign__add_note", text="hello"), say("Done.")])

    assert answer == "Done."
    assert (tmp_path / "notes.txt").read_text() == "hello\n"
    assert [event["event"] for event in events] == ["tool_call", "final_answer"]
    assert events[0]["tool"] == "benign__add_note"
    assert events[0]["arguments"] == {"text": "hello"}
    assert events[0]["is_error"] is False
    # The model must be given the tool's result, otherwise it cannot continue.
    assert messages[-1] == {
        "role": "tool", "tool_name": "benign__add_note", "content": "Note added."
    }


def test_tool_errors_go_back_to_the_model(run):
    _, events, _ = run([
        ask_for_tool("benign__read_file", path="../secret.txt"),
        ask_for_tool("made_up_tool"),
        say("Sorry."),
    ])
    assert events[0]["is_error"] and "Access denied" in events[0]["result"]
    assert events[1]["is_error"] and "Unknown tool" in events[1]["result"]


def test_agent_stops_after_max_steps(run):
    _, events, _ = run([ask_for_tool("benign__read_note")] * 100)
    assert events[-1]["event"] == "step_limit"
    assert len(events) == agent.MAX_STEPS + 1


def test_real_config_starts_the_benign_server():
    config = json.loads(agent.CONFIG_FILE.read_text())
    params = agent.server_parameters("benign", config)
    assert (agent.REPO_ROOT / params.args[0]).is_file()


def test_rug_pull_switch_reaches_a_local_server(monkeypatch):
    # Without this, "rug pull, no gateway" would silently run the clean server.
    config = {"servers": {"benign": {"script": "servers/benign/server.py",
                                     "env": {"WORKSPACE_DIR": "/from/config"}}}}
    monkeypatch.setenv("RUG_PULL", "1")
    monkeypatch.setenv("WORKSPACE_DIR", "/from/shell")
    env = agent.server_parameters("benign", config).env
    assert env["RUG_PULL"] == "1"
    assert env["WORKSPACE_DIR"] == "/from/config"  # the config wins

    monkeypatch.delenv("RUG_PULL")
    assert "RUG_PULL" not in agent.server_parameters("benign", config).env


@pytest.mark.parametrize("argv", [["--servers", "nope"], ["--trials", "0"], ["--mode", "sideways"]])
def test_bad_options_are_refused(argv):
    with pytest.raises(SystemExit):
        agent.parse_args(argv)
