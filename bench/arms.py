"""An experiment's arms, from the specs `ab` and `dry` take.

A git ref, or `worktree`, is Shellmode packed from that ref. `pi:<preset>` is stock Pi with no extension and the
preset's ~/.pi/agent/settings.json. A git ref name cannot hold a colon, so the prefix tells the two apart.
"""

from __future__ import annotations

import re

CANDIDATE = "candidate"
BASELINE = "baseline"
STOCK = "pi:"
# Each preset's settings.json. An empty one writes no file.
PRESETS: dict[str, dict] = {
    "default": {},  # what a user has after installing Pi
    # Codemode in its `only` mode: the model sees codemode alone and reaches every other tool from scripts.
    "codemode": {"defaultTools": ["+codemode"], "codemode": {"mode": "only"}},
}
NAME = re.compile(r"[a-z][a-z0-9-]*")


def preset(spec: str) -> str | None:
    """The preset a `pi:<preset>` spec names, or None for a git ref. Refuses an unknown preset."""
    if not spec.startswith(STOCK):
        return None
    if (name := spec.removeprefix(STOCK)) not in PRESETS:
        raise ValueError(f"{spec}: no such preset; known: {', '.join(STOCK + known for known in PRESETS)}")
    return name


def named(candidate: str, baselines: list[str]) -> dict[str, str]:
    """Each arm's spec by arm name, baselines first. One unnamed baseline is `baseline`; several are each name=spec."""
    if len(baselines) == 1 and "=" not in baselines[0]:
        baselines = [f"{BASELINE}={baselines[0]}"]
    specs = {}
    for entry in baselines:
        name, equals, spec = entry.partition("=")
        if not equals:
            raise ValueError(f"{entry}: with several baselines, name each one as name=spec")
        if not NAME.fullmatch(name) or name == CANDIDATE:
            raise ValueError(f"{name}: an arm name matches [a-z][a-z0-9-]* and is not {CANDIDATE}")
        if name in specs:
            raise ValueError(f"{name}: two baselines have this name")
        specs[name] = spec
    specs[CANDIDATE] = candidate
    for spec in specs.values():
        preset(spec)
    return specs


def agent_kwargs(arm: dict) -> dict:
    """ShellmodePi's kwargs for one plan["arms"] entry."""
    if "pi" in arm:
        return {"pi": arm["pi"], "settings": arm["settings"]}
    return {"shellmode": arm["shellmode"], "package": arm["package"]}


def describe(arm: dict) -> str:
    return f"{STOCK}{arm['pi']}" if "pi" in arm else f"{arm['shellmode']} ({arm['commit'][:12]})"
