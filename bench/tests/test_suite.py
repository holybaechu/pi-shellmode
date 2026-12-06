from suite import BENCH, SOURCES, SPLITS, candidates, load, selections, swe_rebench_order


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
