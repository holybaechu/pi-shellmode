from cli import pick, prompt_size_line


def test_the_prompt_size_line_shows_both_arms_and_the_signed_difference():
    line = prompt_size_line("shellbench:t1", ("main", 41_210), ("worktree", 39_877))
    assert line == ("shellbench:t1: baseline main 41,210 chars, candidate worktree 39,877 chars, "
                    "candidate - baseline -1,333 chars")


def test_an_arm_that_sent_no_request_shows_a_dash_instead_of_failing_the_report():
    line = prompt_size_line("swe-rebench:t2", ("main", None), ("worktree", 39_877))
    assert line == ("swe-rebench:t2: baseline main - chars, candidate worktree 39,877 chars, "
                    "candidate - baseline - chars")


def test_ab_picks_one_split_and_only_the_named_sources():
    tasks = [{"task": "a", "split": "heldout", "source": "automationbench"},
             {"task": "b", "split": "heldout", "source": "shellbench"},
             {"task": "c", "split": "dev", "source": "automationbench"}]
    assert [t["task"] for t in pick(tasks, "heldout", ["automationbench"])] == ["a"]
    assert [t["task"] for t in pick(tasks, "heldout", None)] == ["a", "b"]
