import json
from pathlib import Path

import pytest

from runs import (
    RunKey,
    Status,
    Verdict,
    backoff,
    classify,
    end_line,
    evidence,
    fold,
    given_up,
    parse_reset,
    pending,
    read_ledger,
    start_line,
)

NOW = 1_796_400_000.0


def assistant(text: str = "done", stop: str = "stop", error: str | None = None) -> dict:
    message = {"role": "assistant", "content": [{"type": "text", "text": text}], "stopReason": stop}
    if error:
        message["errorMessage"] = error
    return {"type": "message", "message": message}


def tool_result(text: str) -> dict:
    return {"type": "message", "message": {"role": "toolResult", "content": [{"type": "text", "text": text}]}}


def lines(events) -> str:
    return "\n".join(e if isinstance(e, str) else json.dumps(e) for e in events)


def trial(tmp_path: Path, *, reward=None, exception=None, session=(), pi_txt=(), judge=(), judge_stderr=(),
          scorecard=None) -> Path:
    root = tmp_path / "trial"
    (root / "agent" / "pi" / "sessions").mkdir(parents=True)
    result = {"verifier_result": {"rewards": {"reward": reward}} if reward is not None else None,
              "exception_info": {"exception_type": exception, "exception_message": "..."} if exception else None}
    (root / "result.json").write_text(json.dumps(result))
    (root / "agent" / "pi" / "sessions" / "s.jsonl").write_text(lines(session))
    (root / "agent" / "pi.txt").write_text(lines(pi_txt))
    if judge or judge_stderr or scorecard:
        (root / "verifier" / "judge").mkdir(parents=True)
        (root / "verifier" / "judge" / "turn-0-0.jsonl").write_text(lines(judge))
        (root / "verifier" / "judge" / "turn-0-0.stderr").write_text(lines(judge_stderr))
        if scorecard:
            (root / "verifier" / "scorecard.json").write_text(json.dumps({"status": scorecard}))
    return root


def verdict(tmp_path, **kwargs) -> Verdict:
    return classify(evidence(trial(tmp_path, **kwargs)), now=NOW)


RATE_LIMITED = '429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of requests has exceeded your rate limit"}}'


def test_solved(tmp_path):
    assert verdict(tmp_path, reward=1.0, session=[assistant()]).status is Status.SOLVED


def test_graded_failure_is_unsolved(tmp_path):
    assert verdict(tmp_path, reward=0.0, session=[assistant()]).status is Status.UNSOLVED


def test_agent_timeout_is_unsolved(tmp_path):
    result = verdict(tmp_path, reward=0.0, exception="AgentTimeoutError", session=[assistant()])
    assert result.status is Status.UNSOLVED


def test_rate_limit_that_ended_the_run_is_limited_not_unsolved(tmp_path):
    result = verdict(tmp_path, reward=0.0, exception="NonZeroAgentExitCodeError",
                     session=[assistant(), assistant("", "error", RATE_LIMITED)])
    assert result.status is Status.LIMITED
    assert result.reset_at is None


def test_rate_limit_even_when_pi_exited_cleanly_and_the_verifier_graded(tmp_path):
    result = verdict(tmp_path, reward=0.0, session=[assistant("", "error", "529 overloaded_error: Overloaded")])
    assert result.status is Status.LIMITED


def test_usage_limit_with_its_reset_time(tmp_path):
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError",
                     session=[assistant("", "error", "Claude AI usage limit reached|1796410800")])
    assert result.status is Status.LIMITED
    assert result.reset_at == 1_796_410_800


def test_retry_that_gave_up_counts_as_the_ending(tmp_path):
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError", session=[assistant()],
                     pi_txt=[{"type": "auto_retry_end", "success": False, "finalError": "429 Too Many Requests"}])
    assert result.status is Status.LIMITED


RECOVERED = {
    "session": [assistant("", "error", RATE_LIMITED), assistant("fixed it")],
    "pi_txt": [{"type": "auto_retry_start", "errorMessage": RATE_LIMITED}, {"type": "auto_retry_end", "success": True},
               f"Retrying after {RATE_LIMITED}"],
}


def test_a_limit_pi_recovered_from_before_succeeding_is_solved(tmp_path):
    assert verdict(tmp_path, reward=1.0, **RECOVERED).status is Status.SOLVED


def test_a_limit_pi_recovered_from_does_not_explain_a_later_failure(tmp_path):
    result = verdict(tmp_path, exception="VerifierTimeoutError", **RECOVERED)
    assert result.status is Status.ERRORED


def test_a_terminal_rate_limit_is_limited(tmp_path):
    result = verdict(tmp_path, exception="PiRunError", session=[assistant(), assistant("", "error", RATE_LIMITED)])
    assert result.status is Status.LIMITED


def test_limit_words_in_tool_output_are_task_content(tmp_path):
    session = [tool_result("HTTP 429 Too Many Requests handler raises RateLimitError"), assistant()]
    assert verdict(tmp_path, reward=0.0, session=session).status is Status.UNSOLVED


def test_a_timeout_with_403_in_tool_output_is_unsolved(tmp_path):
    session = [assistant("checking", "toolUse"), tool_result("HTTP/1.1 403 Forbidden")]
    pi_txt = ['{"type":"tool_execution_end","result":{"content":[{"type":"text","text":"HTTP/1.1 403 Forbidden\\n<h']
    result = verdict(tmp_path, exception="AgentTimeoutError", session=session, pi_txt=pi_txt)
    assert result.status is Status.UNSOLVED


def test_a_truncated_json_line_is_not_a_diagnostic(tmp_path):
    session = [assistant("testing the limiter", "toolUse")]
    pi_txt = ['{"type":"tool_execution_end","result":{"content":[{"type":"text","text":"' + RATE_LIMITED[:40]]
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError", session=session, pi_txt=pi_txt)
    assert result.status is Status.ERRORED


def test_line_numbers_and_ports_in_plain_output_are_not_status_codes(tmp_path):
    pi_txt = ["Error: listen EADDRINUSE: address already in use :::4290",
              "    at Server.listen (/app/server.js:429:13)", "    at main (/app/index.js:401:7)", "GET /admin 403 12ms"]
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError", session=[assistant("", "toolUse")], pi_txt=pi_txt)
    assert result.status is Status.ERRORED


def test_an_infra_failure_reports_the_limit_pi_printed_before_it_died(tmp_path):
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError", pi_txt=[f"Error: {RATE_LIMITED}"])
    assert result.status is Status.LIMITED


def test_judge_rate_limit_is_limited(tmp_path):
    judge = [{"type": "message_end", "message": {"role": "assistant", "stopReason": "error",
                                                 "errorMessage": "overloaded_error"}}]
    result = verdict(tmp_path, exception="RewardFileNotFoundError", session=[assistant()], judge=judge)
    assert result.status is Status.LIMITED


def test_a_judge_error_never_turns_an_agent_timeout_into_a_limit(tmp_path):
    judge = [{"type": "message_end", "message": {"role": "assistant", "stopReason": "error",
                                                 "errorMessage": '529 {"type":"error","error":{"type":"overloaded_error"}}'}}]
    result = verdict(tmp_path, exception="AgentTimeoutError", session=[assistant("", "toolUse")], judge=judge,
                     judge_stderr=[RATE_LIMITED])
    assert result.status is Status.UNSOLVED


def test_judge_unresolved_counts_as_not_passing(tmp_path):
    result = verdict(tmp_path, exception="RewardFileNotFoundError", session=[assistant()], scorecard="unresolved")
    assert result.status is Status.UNSOLVED


def test_refused_credential_is_fatal(tmp_path):
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError",
                     session=[assistant("", "error", '401 {"type":"authentication_error","message":"invalid bearer token"}')])
    assert result.status is Status.FATAL


def test_an_expired_token_is_fatal(tmp_path):
    error = '401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}'
    result = verdict(tmp_path, exception="PiRunError", session=[assistant(), assistant("", "error", error)])
    assert result.status is Status.FATAL


def test_infra_failure_is_errored(tmp_path):
    assert verdict(tmp_path, exception="EnvironmentStartTimeoutError").status is Status.ERRORED


def test_unexplained_agent_error_is_errored(tmp_path):
    result = verdict(tmp_path, exception="NonZeroAgentExitCodeError",
                     session=[assistant("", "error", "socket hang up")])
    assert result.status is Status.ERRORED


def test_watchdog_kill_is_errored(tmp_path):
    assert classify(evidence(trial(tmp_path, reward=1.0), killed="past the 90 min wall cap")).status is Status.ERRORED


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ('retry-after: 120', NOW + 120),
        ('"retry_after": "30"', NOW + 30),
        ("Please try again in 5 minutes", NOW + 300),
        ("usage limit reached|1796410800", 1_796_410_800),
        ('"anthropic-ratelimit-unified-reset": "1796403600"', 1_796_403_600),
        ("limit resets at 2026-12-04T19:00:00Z", 1_796_410_800),
        ("limit resets at 2026-12-04T19:00:00z", 1_796_410_800),
        ("limit resets at 2026-02-30T00:00:00Z", None),
        ("usage limit reached|1700000000", None),
        ("rate limited", None),
    ],
)
def test_parse_reset(text, expected):
    assert parse_reset(text, NOW) == expected


def test_backoff_doubles_from_five_minutes_and_caps_at_45():
    assert [backoff(n) for n in range(1, 7)] == [300, 600, 1200, 2400, 2700, 2700]


KEYS = [RunKey(f"shellbench:t{i}", arm, 1, "claude-sonnet-5-5") for i in range(1, 4) for arm in ("baseline", "candidate")]


def ledger(*attempts: tuple[RunKey, int, Status]) -> dict:
    lines = []
    for key, n, status in attempts:
        lines.append(start_line(key, n, NOW))
        if status is not Status.INCOMPLETE:
            lines.append(end_line(key, n, NOW, Verdict(status, "x"), None))
    return fold(lines)


def test_resume_skips_finished_runs_and_reruns_the_rest_in_plan_order():
    solved, unsolved, errored, cut_off, limited, fresh = KEYS
    state = ledger(
        (solved, 1, Status.SOLVED),
        (unsolved, 1, Status.ERRORED), (unsolved, 2, Status.UNSOLVED),
        (errored, 1, Status.ERRORED), (errored, 2, Status.ERRORED),
        (cut_off, 1, Status.INCOMPLETE),
        *[(limited, n, Status.LIMITED) for n in range(1, 6)],
    )
    assert pending(KEYS, state) == [errored, cut_off, limited, fresh]
    assert given_up(KEYS, state) == []


def test_a_run_is_given_up_after_three_errors_but_limits_never_use_the_budget():
    key = KEYS[0]
    state = ledger((key, 1, Status.ERRORED), (key, 2, Status.LIMITED), (key, 3, Status.FATAL),
                   (key, 4, Status.ERRORED), (key, 5, Status.INCOMPLETE), (key, 6, Status.ERRORED))
    assert pending([key], state) == []
    assert given_up([key], state) == [key]


def test_resume_is_idempotent_once_everything_is_final():
    state = ledger(*[(key, 1, Status.SOLVED) for key in KEYS])
    assert pending(KEYS, state) == pending(KEYS, state) == []


START = json.dumps(start_line(KEYS[0], 1, NOW))
END = json.dumps(end_line(KEYS[0], 1, NOW, Verdict(Status.SOLVED, "x"), None))


def test_the_ledger_skips_a_last_line_a_kill_cut_off(tmp_path):
    path = tmp_path / "ledger.jsonl"
    path.write_text(f"{START}\n{END[:40]}", encoding="utf-8")
    assert read_ledger(path)[KEYS[0]][-1].status is Status.INCOMPLETE


def test_the_ledger_still_refuses_a_broken_line_before_the_last(tmp_path):
    path = tmp_path / "ledger.jsonl"
    path.write_text(f"{START}\n{END[:40]}\n{START}", encoding="utf-8")
    with pytest.raises(ValueError):
        read_ledger(path)
