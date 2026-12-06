import math

import pytest

from stats import ArmCosts, ArmSolved, gate, primary, sign_flip_p, task_ratios


def test_three_task_example():
    costs = {
        "a": ArmCosts([1.0, 2.0, 3.0], [4.0, 4.0, 4.0]),
        "b": ArmCosts([3.0], [1.0, 2.0]),
        "c": ArmCosts([1.0, 1.0], [4.0]),
    }
    result = primary(costs)
    assert result.ratios == pytest.approx({"a": 0.5, "b": 2.0, "c": 0.25})
    assert result.r == pytest.approx(2 ** (-2 / 3))
    assert result.p == pytest.approx(6 / 8)
    assert result.exact


@pytest.mark.parametrize("n", [1, 5, 12, 20])
def test_all_tasks_one_way_gives_the_minimum_p(n):
    p, exact = sign_flip_p([math.log(0.8)] * n)
    assert exact
    assert p == pytest.approx(2 / 2**n)


def test_unequal_magnitudes_one_way_still_give_the_minimum_p():
    p, _ = sign_flip_p([math.log(r) for r in (0.9, 0.5, 0.7, 0.95)])
    assert p == pytest.approx(2 / 16)


def test_every_ratio_one_gives_p_one():
    costs = {task: ArmCosts([0.3, 0.5], [0.4, 0.4]) for task in "abcd"}
    result = primary(costs)
    assert result.r == pytest.approx(1.0)
    assert result.p == 1.0


def test_swapping_arms_inverts_r_and_keeps_p():
    costs = {"a": ArmCosts([1.0], [2.0]), "b": ArmCosts([3.0], [2.5]), "c": ArmCosts([0.7], [1.4]),
             "d": ArmCosts([2.0], [2.2])}
    swapped = {task: ArmCosts(candidate=arms.baseline, baseline=arms.candidate) for task, arms in costs.items()}
    forward, backward = primary(costs), primary(swapped)
    assert backward.r == pytest.approx(1 / forward.r)
    assert backward.p == pytest.approx(forward.p)


def test_more_than_twenty_tasks_samples_with_the_plus_one_rule():
    p, exact = sign_flip_p([math.log(0.5)] * 21)
    assert not exact
    assert p == pytest.approx(1 / 50_001, abs=3 / 50_001)


def test_ratios_reject_empty_or_nonpositive_arms():
    with pytest.raises(ValueError):
        task_ratios({"a": ArmCosts([], [1.0])})
    with pytest.raises(ValueError):
        task_ratios({"a": ArmCosts([0.0], [1.0])})


CANDIDATE_ONLY, BASELINE_ONLY = ArmSolved(True, False), ArmSolved(False, True)
BOTH, NEITHER = ArmSolved(True, True), ArmSolved(False, False)


@pytest.mark.parametrize(
    ("pairs", "p"),
    [
        ([BASELINE_ONLY] * 5, 1 / 32),
        ([BASELINE_ONLY] * 4, 1 / 16),
        ([BASELINE_ONLY] * 5 + [BOTH] * 20 + [NEITHER] * 20, 1 / 32),
        ([CANDIDATE_ONLY, BASELINE_ONLY], 3 / 4),
        ([CANDIDATE_ONLY] * 5, 1.0),
        ([BOTH, NEITHER], 1.0),
        ([], 1.0),
    ],
)
def test_gate_p_is_the_exact_lower_binomial_tail_of_the_pairs_one_arm_solved(pairs, p):
    result = gate(pairs)
    assert result.p == p
    assert result.passed is (p >= 0.05)


def test_gate_counts_solved_runs_per_arm_and_the_pairs():
    result = gate([CANDIDATE_ONLY, BASELINE_ONLY, BASELINE_ONLY, BOTH, NEITHER])
    assert (result.candidate_solved, result.baseline_solved, result.pairs) == (2, 3, 5)


def test_gate_takes_any_iterable_of_pairs():
    assert gate(iter([BASELINE_ONLY] * 5)).p == 1 / 32
