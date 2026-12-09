import copy
import importlib.util

from suite import BENCH

spec = importlib.util.spec_from_file_location("generate", BENCH / "automationbench" / "generate.py")
generate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generate)


def gmail_find_email(world, query: str, label: str | None = None, max_results: int = 10) -> str: ...


def gmail_list_labels(world, include_hidden: bool = False) -> str: ...


def schema(**properties) -> dict:
    """A tool's parameters as upstream's strict schemas give them: every one required, no null default."""
    return {"properties": properties, "required": list(properties), "title": "args", "type": "object",
            "additionalProperties": False}


UPSTREAM = {
    "gmail_find_email": {"name": "gmail_find_email", "description": "Find emails.", "parameters": schema(
        query={"type": "string"}, label={"anyOf": [{"type": "string"}, {"type": "null"}]},
        max_results={"default": 10, "type": "integer"})},
    "gmail_list_labels": {"name": "gmail_list_labels", "description": "List labels.", "parameters": schema(
        include_hidden={"default": False, "type": "boolean"})},
}


def without_required(tool: dict) -> dict:
    return {**tool, "parameters": {k: v for k, v in tool["parameters"].items() if k != "required"}}


def test_a_plain_schema_requires_only_the_parameters_with_no_default_and_changes_nothing_else():
    upstream = copy.deepcopy(UPSTREAM)
    plain = generate.plain_defs(upstream, [gmail_find_email, gmail_list_labels])
    assert plain["gmail_find_email"]["parameters"]["required"] == ["query"]
    # A tool whose every parameter has a default requires none, and says so as pydantic does: no `required` key.
    assert "required" not in plain["gmail_list_labels"]["parameters"]
    assert {name: without_required(tool) for name, tool in plain.items()} == {
        name: without_required(tool) for name, tool in UPSTREAM.items()}
    # The tool's text changes only in its required list, which keeps its place.
    assert list(plain["gmail_find_email"]["parameters"]) == list(UPSTREAM["gmail_find_email"]["parameters"])
    assert upstream == UPSTREAM
