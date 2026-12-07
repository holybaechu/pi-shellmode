from __future__ import annotations

import json
import re
from collections.abc import Iterable
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from enum import StrEnum
from pathlib import Path
from typing import Literal

import harbor_io

MAX_ERRORS = 3
MAX_CONCURRENT = 3


class Status(StrEnum):
    SOLVED = "solved"
    UNSOLVED = "unsolved"
    LIMITED = "limited"
    ERRORED = "errored"
    FATAL = "fatal"
    INCOMPLETE = "incomplete"  # no end line: still running, or cut off. No verdict has it.


FINAL = {Status.SOLVED, Status.UNSOLVED}

Arm = Literal["baseline", "candidate"]


@dataclass(frozen=True, order=True)
class RunKey:
    task: str
    arm: Arm
    rep: int
    model: str

    @property
    def slug(self) -> str:
        return re.sub(r"[^A-Za-z0-9_.-]+", "-", f"{self.task}-{self.arm}-r{self.rep}-{self.model}")


@dataclass(frozen=True)
class Verdict:
    status: Status
    reason: str
    reset_at: float | None = None


@dataclass(frozen=True)
class Evidence:
    reward: float | None = None
    exception_type: str | None = None
    exception_message: str = ""
    agent_errors: tuple[str, ...] = ()
    judge_errors: tuple[str, ...] = ()
    stderr: tuple[str, ...] = ()
    judge_status: str | None = None
    killed: str | None = None


# Anthropic's API errors read `429 {"type":"error","error":{"type":"rate_limit_error",...}}`. A status
# code counts only in that shape, or before its reason phrase, so line numbers and ports never match.
LIMIT = re.compile(
    r"\b(429|529)\s*(\{|status code|too many requests|overloaded)|rate_limit_error|overloaded_error"
    r"|too many requests|rate[ _-]?limit|usage[ _-]?limit|out of (extra )?usage|plan limit",
    re.IGNORECASE,
)
AUTH = re.compile(
    r"\b(401|403)\s*(\{|status code|unauthorized|forbidden)|authentication_error|permission_error"
    r"|invalid (x-api-key|api[ _-]?key|bearer token|oauth token)|(oauth )?token (has )?(expired|been revoked)",
    re.IGNORECASE,
)


def _first(pattern: re.Pattern, texts: Iterable[str]) -> str | None:
    return next((text for text in texts if pattern.search(text)), None)


def classify(evidence: Evidence, now: float | None = None) -> Verdict:
    if evidence.killed:
        return Verdict(Status.ERRORED, f"watchdog: {evidence.killed}")
    if auth := _first(AUTH, evidence.agent_errors):
        return Verdict(Status.FATAL, f"credential refused: {auth[:300]}")
    if limit := _first(LIMIT, evidence.agent_errors):
        return Verdict(Status.LIMITED, limit[:300], parse_reset(limit, now))
    if evidence.exception_type == "AgentTimeoutError":
        return Verdict(Status.UNSOLVED, "agent timeout")
    if evidence.agent_errors:
        return Verdict(Status.ERRORED, f"agent error: {evidence.agent_errors[-1][:300]}")
    if auth := _first(AUTH, evidence.judge_errors):
        return Verdict(Status.FATAL, f"judge credential refused: {auth[:300]}")
    if limit := _first(LIMIT, evidence.judge_errors):
        return Verdict(Status.LIMITED, limit[:300], parse_reset(limit, now))
    if evidence.judge_status == "unresolved":
        return Verdict(Status.UNSOLVED, "the judge left a gating item unresolved")
    if evidence.judge_errors:
        return Verdict(Status.ERRORED, f"judge error: {evidence.judge_errors[-1][:300]}")
    if evidence.exception_type or evidence.reward is None:
        if auth := _first(AUTH, evidence.stderr):
            return Verdict(Status.FATAL, f"credential refused: {auth[:300]}")
        if limit := _first(LIMIT, evidence.stderr):
            return Verdict(Status.LIMITED, limit[:300], parse_reset(limit, now))
        if evidence.exception_type:
            return Verdict(Status.ERRORED, f"{evidence.exception_type}: {evidence.exception_message[:300]}")
        return Verdict(Status.ERRORED, "no reward")
    return Verdict(Status.SOLVED if evidence.reward >= 1 else Status.UNSOLVED, f"reward {evidence.reward}")


_UNITS = {"s": 1, "sec": 1, "second": 1, "seconds": 1, "m": 60, "min": 60, "minute": 60, "minutes": 60,
          "h": 3600, "hour": 3600, "hours": 3600}
_MAX_WAIT = 8 * 24 * 3600


def parse_reset(text: str, now: float | None = None) -> float | None:
    now = datetime.now(timezone.utc).timestamp() if now is None else now
    candidates = []
    if match := re.search(r"retry[-_ ]after[\"']?\s*[:=]\s*[\"']?(\d+(?:\.\d+)?)", text, re.IGNORECASE):
        candidates.append(now + float(match.group(1)))
    if match := re.search(r"(?:try again|retry) in (\d+(?:\.\d+)?)\s*([a-z]+)", text, re.IGNORECASE):
        if unit := _UNITS.get(match.group(2).lower()):
            candidates.append(now + float(match.group(1)) * unit)
    for match in re.finditer(r"(?:\||reset\D{0,40}?)(\d{10})(?!\d)", text, re.IGNORECASE):
        candidates.append(float(match.group(1)))
    iso = r"(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)"
    for match in re.finditer(r"reset\D{0,20}?" + iso, text, re.IGNORECASE):
        try:
            moment = datetime.fromisoformat(re.sub(r"[zZ]$", "+00:00", match.group(1)))
        except ValueError:
            continue
        candidates.append((moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)).timestamp())
    future = [moment for moment in candidates if now < moment <= now + _MAX_WAIT]
    return max(future) if future else None


def backoff(pauses: int) -> float:
    return min(300.0 * 2 ** (max(pauses, 1) - 1), 2700.0)


def _events(path: Path) -> Iterable[dict | str]:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []
    out = []
    for line in map(str.strip, lines):
        try:
            event = json.loads(line)
        except ValueError:
            if line and not line.startswith("{"):
                out.append(line)
            continue
        if isinstance(event, dict):
            out.append(event)
    return out


def pi_run(paths: Iterable[Path]) -> tuple[tuple[str, ...], tuple[str, ...]]:
    errors: list[str] = []
    plain: list[str] = []
    finished = False
    for path in paths:
        last = None
        for event in _events(path):
            if isinstance(event, str):
                plain.append(event)
                continue
            message = event.get("message")
            if event.get("type") in ("message", "message_end") and isinstance(message, dict) \
                    and message.get("role") == "assistant":
                last = message
            if event.get("type") == "auto_retry_end" and event.get("success") is False:
                errors.append(str(event.get("finalError") or event.get("errorMessage") or "retries failed"))
        if last and last.get("stopReason") == "error":
            errors.append(str(last.get("errorMessage") or "error"))
        finished |= bool(last) and last.get("stopReason") in ("stop", "length")
    return tuple(errors), (() if finished and not errors else tuple(plain))


def evidence(trial_dir: Path, killed: str | None = None) -> Evidence:
    result = harbor_io.read_json(trial_dir / "result.json") or {}
    exception = result.get("exception_info") or {}
    rewards = (result.get("verifier_result") or {}).get("rewards") or {}
    agent = trial_dir / "agent"
    agent_errors, agent_plain = pi_run([*sorted((agent / "pi" / "sessions").glob("*.jsonl")), agent / "pi.txt"])
    judge_errors, judge_plain = [], []
    for turn in sorted((trial_dir / "verifier" / "judge").glob("turn-*.jsonl")):
        errors, plain = pi_run([turn, turn.with_suffix(".stderr")])
        judge_errors += errors
        judge_plain += plain
    return Evidence(
        reward=rewards.get("reward"),
        exception_type=exception.get("exception_type"),
        exception_message=str(exception.get("exception_message") or ""),
        agent_errors=agent_errors,
        judge_errors=tuple(judge_errors),
        stderr=agent_plain + tuple(judge_plain),
        judge_status=(harbor_io.read_json(trial_dir / "verifier" / "scorecard.json") or {}).get("status"),
        killed=killed,
    )


@dataclass
class Attempt:
    key: RunKey
    n: int
    status: Status = Status.INCOMPLETE
    reason: str = ""
    trial_dir: str | None = None


def start_line(key: RunKey, n: int, at: float) -> dict:
    return {"event": "start", "key": asdict(key), "attempt": n, "at": at}


def end_line(key: RunKey, n: int, at: float, verdict: Verdict, trial_dir: Path | None) -> dict:
    return {"event": "end", "key": asdict(key), "attempt": n, "at": at, "status": verdict.status.value,
            "reason": verdict.reason, "reset_at": verdict.reset_at,
            "trial_dir": trial_dir.as_posix() if trial_dir else None}


def fold(lines: Iterable[dict]) -> dict[RunKey, list[Attempt]]:
    attempts: dict[RunKey, dict[int, Attempt]] = {}
    for line in lines:
        key = RunKey(**line["key"])
        attempt = attempts.setdefault(key, {}).setdefault(line["attempt"], Attempt(key, line["attempt"]))
        if line["event"] == "end":
            attempt.status = Status(line["status"])
            attempt.reason, attempt.trial_dir = line["reason"], line["trial_dir"]
    return {key: [by_n[n] for n in sorted(by_n)] for key, by_n in attempts.items()}


def read_ledger(path: Path) -> dict[RunKey, list[Attempt]]:
    if not path.is_file():
        return {}
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    if lines and not text.endswith("\n"):
        try:
            json.loads(lines[-1])
        except ValueError:
            lines.pop()  # cut off by a supervisor killed mid-write
    return fold(json.loads(line) for line in lines if line.strip())


def final(attempts: list[Attempt]) -> Attempt | None:
    return next((attempt for attempt in reversed(attempts) if attempt.status in FINAL), None)


def errors(attempts: list[Attempt]) -> int:
    return sum(attempt.status is Status.ERRORED for attempt in attempts)


def pending(plan: list[RunKey], ledger: dict[RunKey, list[Attempt]]) -> list[RunKey]:
    out = []
    for key in plan:
        attempts = ledger.get(key, [])
        if final(attempts) is None and errors(attempts) < MAX_ERRORS:
            out.append(key)
    return out


def given_up(plan: list[RunKey], ledger: dict[RunKey, list[Attempt]]) -> list[RunKey]:
    return [key for key in plan
            if final(ledger.get(key, [])) is None and errors(ledger.get(key, [])) >= MAX_ERRORS]
