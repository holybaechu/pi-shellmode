import asyncio
import json
import shutil
from pathlib import Path

import pytest
from harbor.agents.installed.base import NonZeroAgentExitCodeError
from harbor.agents.installed.pi import Pi
from harbor.models.agent.context import AgentContext
from harbor.models.task.config import MCPServerConfig

import cli
from arms import agent_kwargs
from shellmode_agent import TOKEN_FILE_ENV, PiRunError, ShellmodePi

RATE_LIMITED = '429 {"type":"error","error":{"type":"rate_limit_error","message":"rate limited"}}'


class Container:
    """Pi's logs stay in the container until Harbor copies them to the host, after run() returns."""

    def __init__(self, root):
        self.root = root

    def path(self, inside: str):
        return self.root / inside.lstrip("/")

    async def download_file(self, source_path, target_path) -> None:
        shutil.copyfile(self.path(str(source_path)), target_path)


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


class BareImage(Shell):
    """An image with only its package manager: a `command -v` check passes only for what its manager installed."""

    def __init__(self, manager):
        super().__init__()
        self.manager = manager
        self.installed = set()

    async def exec(self, command, user=None, env=None, cwd=None, timeout_sec=None):
        await super().exec(command, user, env)
        found = self.manager if "for manager in" in command else ""
        if " install -y " in command or " add --no-cache " in command:
            self.installed.update(command.split())
        missing = command.startswith("command -v") and command.split()[2] not in self.installed
        return type("Result", (), {"return_code": 1 if missing else 0, "stdout": found, "stderr": ""})()


@pytest.mark.parametrize("manager, install", [("apt-get", "apt-get install -y"), ("apk", "apk add --no-cache")])
@pytest.mark.parametrize("arm", [{"shellmode": "main", "package": "x.tar"}, {"pi": "default"}])
def test_every_arm_installs_python3_and_jq_when_the_image_lacks_them(tmp_path, manager, install, arm):
    shell = BareImage(manager)
    agent = ShellmodePi(logs_dir=tmp_path, model_name="anthropic/claude-sonnet-5-5", **arm)
    asyncio.run(agent.install(shell))
    installs = [command.split(install)[1].split() for command, _ in shell.calls if install in command]
    assert any({"python3", "jq"} <= set(packages) for packages in installs)
    # One index update, not a second one for Pi's curl.
    assert sum("update" in command for command, _ in shell.calls if manager in command) <= 1


class UnknownManagerImage(BareImage):
    """No package manager Harbor knows, so nothing installs, and the tools do not run."""

    def __init__(self):
        super().__init__("")
        self.checked_as = []

    async def exec(self, command, user=None, env=None, cwd=None, timeout_sec=None):
        result = await super().exec(command, user, env, cwd, timeout_sec)
        if "python3 --version" in command:
            self.checked_as.append(user)
            result.return_code, result.stderr = 127, "python3: command not found"
        return result


def test_install_fails_when_the_agent_cannot_run_python3_and_jq(tmp_path):
    # Harbor only warns when it finds no package manager, and checks as root; the trial must not run without the tools.
    shell = UnknownManagerImage()
    agent = ShellmodePi(logs_dir=tmp_path, model_name="anthropic/claude-sonnet-5-5", pi="default")
    with pytest.raises(NonZeroAgentExitCodeError):
        asyncio.run(agent.install(shell))
    assert shell.checked_as == [None]  # The agent's own user, not root.
    assert not any("nvm-sh/nvm" in command for command, _ in shell.calls)
    assert agent._install_env == {}


class ContainerShell(Shell):
    """Keeps each uploaded file's bytes by its path in the container."""

    default_user = None

    def __init__(self):
        super().__init__()
        self.files = {}

    async def upload_file(self, source_path, target_path) -> None:
        self.files[str(target_path)] = Path(source_path).read_bytes()


CODEMODE = {"defaultTools": ["+codemode"], "codemode": {"mode": "only"}}
ZAPIER = MCPServerConfig(name="zapier", transport="streamable-http", url="http://zapier:8000/mcp")
NOTES = MCPServerConfig(name="notes", transport="stdio", command="notes-mcp", args=["--ro"])


def configured(tmp_path, monkeypatch, arm: dict) -> tuple[ShellmodePi, ContainerShell]:
    (tmp_path / "token").write_text("sk-ant-oat01-test")
    monkeypatch.setenv(TOKEN_FILE_ENV, str(tmp_path / "token"))
    agent = ShellmodePi(logs_dir=tmp_path / "logs", model_name="anthropic/claude-sonnet-5-5", mcp_servers=[ZAPIER, NOTES],
                        **agent_kwargs(arm))
    container = ContainerShell()
    asyncio.run(agent.configure(container))
    return agent, container


def stock_arm(tmp_path, spec: str) -> dict:
    return cli.plan_arms(tmp_path, {"arm": spec})["arm"]


@pytest.mark.parametrize("spec, settings, name", [("pi:default", None, "pi-default"),
                                                  ("pi:codemode", CODEMODE, "pi-codemode"),
                                                  ("pi:direct", None, "pi-direct"),
                                                  ("main", None, "pi-shellmode-main")])
def test_an_arm_gets_its_presets_settings_and_only_a_shellmode_arm_gets_the_extension(tmp_path, monkeypatch, spec,
                                                                                    settings, name):
    if spec.startswith("pi:"):
        arm = stock_arm(tmp_path, spec)
    else:
        (tmp_path / "pi-shellmode.tar").write_bytes(b"tar")
        arm = {"shellmode": spec, "commit": "0" * 40, "package": str(tmp_path / "pi-shellmode.tar"), "sha256": "0"}
    agent, container = configured(tmp_path, monkeypatch, arm)

    written = container.files.get("/root/.pi/agent/settings.json")
    assert (json.loads(written) if written else None) == settings
    if settings:
        assert any(command.endswith("chmod 600 /root/.pi/agent/settings.json") for command, _ in container.calls)
    extension = [path for path, data in container.files.items() if data == b"tar"]
    assert bool(extension) == (name == "pi-shellmode-main")
    assert agent.to_agent_info().name == name


def mcp_json(container: ContainerShell) -> dict:
    return json.loads(container.files["/root/.pi/agent/mcp.json"])["mcpServers"]


def recorded_exposure(agent: ShellmodePi) -> str:
    context = AgentContext()
    agent.populate_context_post_run(context)
    return context.metadata["settings"]["mcp_exposure"]


def test_the_direct_arm_declares_every_task_mcp_server_direct_and_records_it(tmp_path, monkeypatch):
    agent, container = configured(tmp_path, monkeypatch, stock_arm(tmp_path, "pi:direct"))
    assert mcp_json(container) == {
        "zapier": {"url": "http://zapier:8000/mcp", "exposure": "direct"},
        "notes": {"command": "notes-mcp", "args": ["--ro"], "exposure": "direct"},
    }
    assert recorded_exposure(agent) == "direct"


@pytest.mark.parametrize("arm", [{"pi": "default", "settings": {}, "exposure": None},
                                 # A plan written before presets had an exposure.
                                 {"pi": "default", "settings": {}}])
def test_an_arm_without_an_exposure_leaves_pi_its_default(tmp_path, monkeypatch, arm):
    agent, container = configured(tmp_path, monkeypatch, arm)
    assert mcp_json(container) == {"zapier": {"url": "http://zapier:8000/mcp"},
                                   "notes": {"command": "notes-mcp", "args": ["--ro"]}}
    assert recorded_exposure(agent) == "pi default (codemode)"
