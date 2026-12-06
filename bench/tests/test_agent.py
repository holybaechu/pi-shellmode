import asyncio
import json
import shutil

import pytest
from harbor.agents.installed.pi import Pi
from harbor.models.agent.context import AgentContext

from shellmode_agent import PiRunError, ShellmodePi

RATE_LIMITED = '429 {"type":"error","error":{"type":"rate_limit_error","message":"rate limited"}}'


class Container:
    """Pi's logs stay in the container until Harbor copies them to the host, after run() returns."""

    def __init__(self, root):
        self.root = root

    def path(self, inside: str):
        return self.root / inside.lstrip("/")

    async def download_file(self, source_path, target_path) -> None:
        shutil.copyfile(self.path(str(source_path)), target_path)

    async def prepare_logs_for_host(self) -> None:  # fixes ownership only; copies nothing
        pass


def run_pi(tmp_path, monkeypatch, *messages: dict) -> None:
    container = Container(tmp_path / "container")

    async def pi_exits_cleanly(self, instruction, environment, context):
        log = container.path((self.environment_logs_dir / self._OUTPUT_FILENAME).as_posix())
        log.parent.mkdir(parents=True)
        log.write_text("\n".join(json.dumps({"type": "message_end", "message": m}) for m in messages))

    monkeypatch.setattr(Pi, "run", pi_exits_cleanly)
    agent = ShellmodePi(logs_dir=tmp_path / "host", model_name="anthropic/claude-sonnet-5-5", shellmode="main",
                        package="x.tar")
    asyncio.run(agent.run("do it", container, AgentContext()))


def test_a_run_that_ended_in_an_api_error_fails_the_agent(tmp_path, monkeypatch):
    with pytest.raises(PiRunError, match="rate_limit_error"):
        run_pi(tmp_path, monkeypatch, {"role": "assistant", "stopReason": "stop"},
               {"role": "assistant", "stopReason": "error", "errorMessage": RATE_LIMITED})


def test_a_run_that_finished_passes(tmp_path, monkeypatch):
    run_pi(tmp_path, monkeypatch, {"role": "assistant", "stopReason": "error", "errorMessage": RATE_LIMITED},
           {"role": "assistant", "stopReason": "stop"})


class Shell:
    def __init__(self):
        self.calls = []

    async def exec(self, command, user=None, env=None, cwd=None, timeout_sec=None):
        self.calls.append((command, env or {}))
        return type("Result", (), {"return_code": 0, "stdout": "/root", "stderr": ""})()


def test_nvm_installs_under_home_even_when_the_image_sets_xdg_config_home(tmp_path):
    # nvm's installer uses $XDG_CONFIG_HOME/nvm when that is non-empty; Harbor's Pi loads ~/.nvm/nvm.sh.
    shell = Shell()
    agent = ShellmodePi(logs_dir=tmp_path, model_name="anthropic/claude-sonnet-5-5", shellmode="main", package="x.tar")
    asyncio.run(agent.install(shell))
    nvm = [env for command, env in shell.calls if "nvm-sh/nvm" in command]
    assert nvm == [{"XDG_CONFIG_HOME": ""}]
    asyncio.run(agent.exec_as_agent(shell, "pi -p hi"))
    assert shell.calls[-1][1] == {}
