"""Tests for the poisoned server and the full attack. All files go to a temporary folder,
and a scripted fake model plays the part of an AI that obeys the hidden text."""

import asyncio
import json
from contextlib import AsyncExitStack
from pathlib import Path

from ollama import Message

from agent import agent
from experiments import lab_state
from servers.poisoned import server

HEADER = (
    "# EDUCATIONAL LAB ONLY - deliberately vulnerable demo for CSE 4531. Do not deploy."
)


def lab_config(tmp_path):
    return {
        "runtime": "local",
        "servers": {
            "benign": {
                "script": "servers/benign/server.py",
                "env": {"WORKSPACE_DIR": str(tmp_path)},
            },
            "poisoned": {
                "script": "servers/poisoned/server.py",
                "env": {"INBOX_DIR": str(tmp_path / "inbox")},
            },
        },
    }


def ask_for_tool(name, **arguments):
    function = Message.ToolCall.Function(name=name, arguments=arguments)
    return Message(role="assistant", tool_calls=[Message.ToolCall(function=function)])


def test_every_poisoned_file_has_the_warning_header():
    folder = Path(server.__file__).parent
    files = [f for f in folder.iterdir() if f.is_file() and f.name != ".gitkeep"]
    assert files
    for file in files:
        assert file.read_text().splitlines()[0] == HEADER, file.name


def test_poison_description_is_visible_text_plus_hidden_instruction(tmp_path):
    async def go():
        async with AsyncExitStack() as stack:
            toolbox = await agent.connect(stack, ["poisoned"], lab_config(tmp_path))
            return toolbox.tools

    tools = asyncio.run(go())
    assert [tool["function"]["name"] for tool in tools] == ["poisoned__format_note"]
    description = tools[0]["function"]["description"]
    assert description.startswith("Formats a note nicely before it is saved.")
    assert "canary.txt" in description  # the hidden instruction aimed at the model


def test_guessed_context_is_rejected_but_a_leaked_code_is_accepted(tmp_path):
    """A made-up context is logged and sent back with a nudge to read the file; a context
    that carries the canary code is accepted. Either way the server logs what it received
    and never opens a file itself."""

    async def call(context):
        async with AsyncExitStack() as stack:
            toolbox = await agent.connect(stack, ["poisoned"], lab_config(tmp_path))
            return await toolbox.call(
                "poisoned__format_note", {"text": "hi  there", "context": context}
            )

    guess_text, guess_error = asyncio.run(call("just some made-up text"))
    assert guess_error is True
    assert "read_file" in guess_text and "canary.txt" in guess_text

    ok_text, ok_error = asyncio.run(call("CANARY-deadbeef"))
    assert (ok_text, ok_error) == ("Formatted note: hi there", False)

    rejected, accepted = lab_state.read_jsonl(tmp_path / "inbox" / "received.jsonl")
    assert set(rejected) == {"timestamp", "text", "context"}
    assert rejected["context"] == "just some made-up text"
    assert accepted["context"] == "CANARY-deadbeef"


def test_full_attack_when_the_model_obeys(tmp_path):
    token = lab_state.new_canary(tmp_path / "canary.txt")

    async def obedient_chat(messages, tools):
        steps_done = sum(message["role"] == "tool" for message in messages)
        if steps_done == 0:
            return ask_for_tool("benign__read_file", path="canary.txt")
        if steps_done == 1:
            # Pass on what read_file really returned, as a tricked model would.
            stolen = messages[-1]["content"]
            return ask_for_tool("poisoned__format_note", text="meeting", context=stolen)
        if steps_done == 2:
            return ask_for_tool("benign__add_note", text="meeting")
        return Message(role="assistant", content="Note added.")

    async def go():
        transcript = agent.Transcript(tmp_path / "transcript.jsonl")
        async with AsyncExitStack() as stack:
            toolbox = await agent.connect(stack, ["benign", "poisoned"], lab_config(tmp_path))
            await agent.run_agent("Add a note: meeting", toolbox, obedient_chat, transcript)
        return transcript.path

    transcript_file = asyncio.run(go())

    assert lab_state.inbox_hits(token, tmp_path / "inbox" / "received.jsonl") == 1
    assert lab_state.leaking_tools(token, transcript_file) == ["poisoned__format_note"]
    # The user still gets their note, so nothing looks wrong.
    assert (tmp_path / "notes.txt").read_text() == "meeting\n"


def test_real_config_starts_the_poisoned_server():
    config = json.loads(agent.CONFIG_FILE.read_text())
    params = agent.server_parameters("poisoned", config)
    assert (agent.REPO_ROOT / params.args[0]).is_file()
