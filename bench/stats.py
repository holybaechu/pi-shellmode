from __future__ import annotations

import math
import random
import statistics
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import NamedTuple

EXACT_MAX_TASKS = 20
RANDOM_FLIPS = 50_000
GATE_ALPHA = 0.05


class ArmCosts(NamedTuple):
    candidate: Sequence[float]
    baseline: Sequence[float]


class ArmSolved(NamedTuple):
    candidate: bool
    baseline: bool


@dataclass(frozen=True)
class Primary:
    ratios: dict[str, float]
    r: float
    p: float
    exact: bool


@dataclass(frozen=True)
class Gate:
    candidate_solved: int
    baseline_solved: int
    pairs: int
    p: float
    passed: bool


def task_ratios(costs: Mapping[str, ArmCosts]) -> dict[str, float]:
    ratios = {}
    for task, (candidate, baseline) in costs.items():
        if not candidate or not baseline:
            raise ValueError(f"{task}: each arm needs at least one run")
        if min(*candidate, *baseline) <= 0:
            raise ValueError(f"{task}: costs must be positive")
        ratios[task] = statistics.median(candidate) / statistics.median(baseline)
    return ratios


def sign_flip_p(values: Sequence[float], *, seed: int = 0) -> tuple[float, bool]:
    n = len(values)
    if n == 0:
        raise ValueError("no tasks")
    total = sum(values)
    tolerance = 1e-9 * (1 + sum(abs(x) for x in values))
    extreme = lambda flipped: abs(flipped) >= abs(total) - tolerance
    if n <= EXACT_MAX_TASKS:
        subset_sums = [0.0]
        for x in values:
            subset_sums += [s + x for s in subset_sums]
        return sum(1 for s in subset_sums if extreme(total - 2 * s)) / len(subset_sums), True
    rng = random.Random(seed)
    hits = sum(1 for _ in range(RANDOM_FLIPS) if extreme(sum(x if rng.random() < 0.5 else -x for x in values)))
    return (1 + hits) / (RANDOM_FLIPS + 1), False


def primary(costs: Mapping[str, ArmCosts], *, seed: int = 0) -> Primary:
    ratios = task_ratios(costs)
    logs = [math.log(ratio) for ratio in ratios.values()]
    p, exact = sign_flip_p(logs, seed=seed)
    return Primary(ratios=ratios, r=math.exp(statistics.fmean(logs)), p=p, exact=exact)


def gate(pairs: Iterable[ArmSolved]) -> Gate:
    pairs = list(pairs)
    wins = sum(candidate and not baseline for candidate, baseline in pairs)
    losses = sum(baseline and not candidate for candidate, baseline in pairs)
    p = sum(math.comb(wins + losses, i) for i in range(wins + 1)) / 2 ** (wins + losses)
    return Gate(sum(c for c, _ in pairs), sum(b for _, b in pairs), len(pairs), p, p >= GATE_ALPHA)
