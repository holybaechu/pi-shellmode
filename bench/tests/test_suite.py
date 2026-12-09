import json

import pytest

import suite
from suite import (BENCH, PLAIN, SOURCES, SPLITS, TOOLS_FILE, Task, candidates, load, plain_drift, plain_required,
                   selections,
                   swe_rebench_order)


def test_swe_rebench_candidates_follow_the_seeded_rule():
    config = load()
    excluded = config["sources"]["swe-rebench"]["exclude"]
    expected = [name for name in swe_rebench_order(config) if name not in excluded][:24]
    assert [task.name for task in candidates("swe-rebench", config)] == expected


def test_the_swe_rebench_pool_is_the_july_snapshot():
    pool = (BENCH / load()["sources"]["swe-rebench"]["pool"]).read_text(encoding="utf-8").split()
    assert len(pool) == len(set(pool)) == 111


def test_each_source_lists_its_candidates_with_no_excluded_task():
    config = load()
    expected = {"swe-rebench": 24, "shellbench": 20 - len(config["sources"]["shellbench"]["exclude"]),
                "automationbench": 24, "terminal-bench": 16}
    for source, count in expected.items():
        names = [task.name for task in candidates(source, config)]
        assert len(names) == len(set(names)) == count
        assert not set(names) & set(config["sources"][source].get("exclude", []))
        assert all(name and not name.startswith("#") and " " not in name for name in names)


def test_every_source_has_a_freeze_quota_its_candidates_can_fill():
    config = load()
    quotas = selections(config)
    assert set(quotas) == set(SOURCES)
    assert {source: (q.splits, q.max_agent_sec, q.max_cost_usd) for source, q in quotas.items()} == {
        "swe-rebench": ({"heldout": 8, "dev": 4}, 900, None),
        "automationbench": ({"heldout": 8, "dev": 6}, 600, None),
        "shellbench": ({"heldout": 8}, 600, None),
        "terminal-bench": ({"long": 2}, None, 3.0),
    }
    for source, quota in quotas.items():
        assert set(quota.splits) <= set(SPLITS)
        assert quota.total <= len(candidates(source, config))


def test_only_an_automationbench_task_has_a_plain_build():
    cache = BENCH / "automationbench" / "cache"
    assert Task("automationbench", "sales-503", tool_schemas=PLAIN).local_dir == cache / "tasks-plain" / "sales-503"
    assert Task("automationbench", "sales-503").local_dir == cache / "tasks" / "sales-503"
    assert Task("shellbench", "t1", tool_schemas=PLAIN).local_dir == Task("shellbench", "t1").local_dir
    assert Task("swe-rebench", "t2", tool_schemas=PLAIN).local_dir is None


TOOLS = {"tools": [{"name": "find", "parameters": {"properties": {"q": {}, "n": {"default": 5}},
                                                   "required": ["q", "n"]}}]}


def test_plain_requires_the_parameters_upstream_gives_no_default_and_no_null_type():
    properties = {"q": {"type": "string"}, "n": {"default": 5}, "c": {"anyOf": [{"type": "string"}, {"type": "null"}]}}
    assert plain_required({"properties": properties, "required": ["q", "n", "c"]}) == ["q"]


@pytest.fixture
def builds(tmp_path, monkeypatch):
    """An AutomationBench task built twice, the plain build requiring only `q`."""
    monkeypatch.setitem(suite.LOCAL_TASKS, "automationbench", tmp_path / "tasks")
    monkeypatch.setitem(suite.PLAIN_TASKS, "automationbench", tmp_path / "tasks-plain")
    plain_tools = json.loads(json.dumps(TOOLS))
    plain_tools["tools"][0]["parameters"]["required"] = ["q"]
    for root, tools in (("tasks", TOOLS), ("tasks-plain", plain_tools)):
        (tmp_path / root / "t" / TOOLS_FILE).parent.mkdir(parents=True)
        (tmp_path / root / "t" / TOOLS_FILE).write_text(json.dumps(tools), encoding="utf-8")
        (tmp_path / root / "t" / "task.toml").write_text("", encoding="utf-8")
    return tmp_path / "tasks-plain" / "t"


def test_a_plain_build_that_only_requires_fewer_parameters_has_not_drifted(builds):
    assert plain_drift(Task("automationbench", "t")) == []
    assert plain_drift(Task("shellbench", "t")) == []


def rewrite_tools(build, change) -> None:
    tools = json.loads((build / TOOLS_FILE).read_text(encoding="utf-8"))
    change(tools["tools"][0]["parameters"])
    (build / TOOLS_FILE).write_text(json.dumps(tools), encoding="utf-8")


def test_a_plain_tool_whose_parameters_all_have_defaults_lists_none_required(builds):
    rewrite_tools(builds.parents[1] / "tasks" / "t", lambda p: (p["properties"].pop("q"), p.update(required=["n"])))
    rewrite_tools(builds, lambda p: (p["properties"].pop("q"), p.pop("required")))
    assert plain_drift(Task("automationbench", "t")) == []


WRONG_REQUIRED = f"t: {TOOLS_FILE} does not require exactly the parameters upstream gives no default"


@pytest.mark.parametrize("edit, problem", [
    (lambda build: rewrite_tools(build, lambda p: p.update(required=["q", "n", "x"])), WRONG_REQUIRED),
    # As upstream's, which is no plain build, and with a parameter that has no default left out.
    (lambda build: rewrite_tools(build, lambda p: p.update(required=["q", "n"])), WRONG_REQUIRED),
    (lambda build: rewrite_tools(build, lambda p: p.pop("required")), WRONG_REQUIRED),
    (lambda build: rewrite_tools(build, lambda p: p["properties"].pop("n")),
     f"t: {TOOLS_FILE} differs beyond the required parameters"),
    (lambda build: rewrite_tools(build, lambda p: p.update(properties=dict(reversed(p["properties"].items())))),
     f"t: {TOOLS_FILE} differs beyond the required parameters"),
    (lambda build: (build / "task.toml").write_text("[agent]", encoding="utf-8"),
     "t: task.toml differs beyond the required parameters"),
    (lambda build: (build / "extra.py").write_text("", encoding="utf-8"), "t: extra.py is in one build only"),
])
def test_a_plain_build_that_differs_in_anything_else_has_drifted(builds, edit, problem):
    edit(builds)
    assert plain_drift(Task("automationbench", "t")) == [problem]
