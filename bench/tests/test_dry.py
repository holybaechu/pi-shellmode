import json

import pytest

from dry import Outcome, check_agent, missing_tools


@pytest.mark.parametrize("probe, missing", [
    ("PATH=/usr/bin\nPython 3.12.3\njq-1.7\n", []),
    ("Python 3.12.3\nbash: jq: command not found\n", ["jq"]),
    # An env line naming a version, or the command echoed back, is not the tool answering.
    ("PYTHON_VERSION=3.12.3\n$ python3 --version\nbash: python3: command not found\njq-1.7.1\n", ["python3"]),
    ("Python 3.12 is not installed\njq-1: command not found\n", ["python3", "jq"]),
    ("Python 3.11.2\r\njq-1.6-1-a5b5cbe\r\n", []),
    ("", ["python3", "jq"]),
])
def test_missing_tools_reads_each_tools_version_line(probe, missing):
    assert missing_tools(probe) == missing


def captured(tmp_path, tools: list[str]):
    """An Outcome whose endpoint saw a tool call then an answer, each declaring these tools."""
    capture = tmp_path / "capture"
    capture.mkdir()
    for number, reply in enumerate(("tool_use", "text"), start=1):
        body = {"model": "m", "system": "", "tools": [{"name": name, "input_schema": {}} for name in tools],
                "messages": []}
        record = {"path": "/v1/messages", "headers": {}, "auth": {}, "body": body, "reply": reply}
        (capture / f"{number:04d}.json").write_text(json.dumps(record), encoding="utf-8")
    return Outcome("x", tmp_path / "job", capture)


@pytest.mark.parametrize("tools, declared", [
    (["read", "bash", "edit", "write", "mcp__zapier__gmail_find_email"], True),
    (["read", "bash", "edit", "write"], False),
    (["read", "bash", "edit", "write", "mcp__other__gmail_find_email"], False),
])
def test_a_direct_arm_passes_only_when_its_requests_declare_the_task_mcp_tools(tmp_path, tools, declared):
    outcome = captured(tmp_path, tools)
    check_agent(outcome, "t", "m", ["zapier"], {"pi": "direct", "settings": {}, "exposure": "direct"})
    assert ("declares none of the zapier MCP server's tools" not in outcome.failures) == declared
    assert not [failure for failure in outcome.failures if failure.startswith("declares tools")]


@pytest.mark.parametrize("tools, arm, servers, stray", [
    (["read", "bash", "edit", "write", "codemode", "mcp__zapier__find"], {"pi": "default", "settings": {}}, ["zapier"],
     ["mcp__zapier__find"]),
    (["bash", "mcp__zapier__find"], {"shellmode": "main"}, ["zapier"], ["mcp__zapier__find"]),
    # A direct arm declares its task servers' tools, and no other server's.
    (["read", "bash", "edit", "write", "mcp__zapier__find", "mcp__other__find"],
     {"pi": "direct", "settings": {}, "exposure": "direct"}, ["zapier"], ["mcp__other__find"]),
    (["read", "bash", "edit", "write", "mcp__zapier__find"], {"pi": "direct", "settings": {}, "exposure": "direct"}, [],
     ["mcp__zapier__find"]),
])
def test_an_arm_must_not_declare_mcp_tools_it_does_not_reach_directly(tmp_path, tools, arm, servers, stray):
    outcome = captured(tmp_path, tools)
    check_agent(outcome, "t", "m", servers, arm)
    assert f"declares MCP tools {stray}, expected none of them" in outcome.failures


def test_a_direct_arm_must_not_declare_codemode(tmp_path):
    tools = ["read", "bash", "edit", "write", "codemode", "mcp__zapier__find"]
    outcome = captured(tmp_path, tools)
    check_agent(outcome, "t", "m", ["zapier"], {"pi": "direct", "settings": {}, "exposure": "direct"})
    assert f"declares tools {tools}, expected ['read', 'bash', 'edit', 'write']" in outcome.failures
