import pytest

from arms import named, preset


def test_one_unnamed_baseline_is_named_baseline():
    assert named("worktree", ["main"]) == {"baseline": "main", "candidate": "worktree"}


def test_a_stock_spec_names_a_preset_and_a_git_ref_names_none():
    assert [preset(spec) for spec in ("pi:default", "pi:codemode", "pi:direct", "main")] == [
        "default", "codemode", "direct", None]


def test_named_baselines_keep_their_names_and_order_before_the_candidate():
    assert list(named("main", ["codemode=pi:codemode", "default=pi:default"]).items()) == [
        ("codemode", "pi:codemode"), ("default", "pi:default"), ("candidate", "main")]
    assert named("main", ["codemode=pi:codemode"]) == {"codemode": "pi:codemode", "candidate": "main"}


@pytest.mark.parametrize("candidate, baselines", [
    ("pi:nope", ["main"]),
    ("main", ["pi:nope"]),
    ("main", ["main", "pi:codemode"]),
    ("main", ["a=main", "pi:codemode"]),
    ("main", ["a=main", "a=pi:codemode"]),
    ("main", ["candidate=pi:codemode"]),
    ("main", ["Codemode=pi:codemode"]),
    ("main", ["1x=main"]),
])
def test_an_arm_spec_that_cannot_be_named_or_run_is_refused(candidate, baselines):
    with pytest.raises(ValueError):
        named(candidate, baselines)
