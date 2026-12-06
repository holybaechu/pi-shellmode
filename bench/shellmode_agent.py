"""Harbor's Pi agent with Shellmode installed the way a user installs it.

Harbor imports this as `shellmode_agent:ShellmodePi`. Kwargs:
- shellmode: the arm label, a git ref (baseline) or "worktree" (candidate)
- package: host path of the tar `pack.py` built for that arm
- endpoint: dry runs only, the base URL that replaces Anthropic's

Everything goes under ~/.pi/agent, where a user's Pi reads it: the extension in extensions/,
the token in auth.json, task MCP servers in mcp.json. Nothing goes in the run's env or argv.
"""

from __future__ import annotations

import json
import os
import shlex
import tempfile
import uuid
from pathlib import Path
from typing import override

from pydantic import Field

from harbor.agents.installed.pi import Pi, PiOptions
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

import runs

PI_VERSION = "1.7.0"
TOKEN_FILE_ENV = "SHELLMODE_BENCH_TOKEN_FILE"
DEFAULT_TOKEN_FILE = Path("~/.config/shellmode-bench/anthropic-token")
OAUTH_MARK = "sk-ant-oat"


class TokenError(RuntimeError):
    pass


class PiRunError(RuntimeError):
    """Pi exited 0 but its run ended in an error: its last reply failed, or its retries gave up.

    Raising it from run() records the error on the trial, so the job's error policy skips grading
    while Harbor still reads the run's tokens and cost.
    """


def token_path() -> Path:
    return Path(os.environ.get(TOKEN_FILE_ENV) or DEFAULT_TOKEN_FILE).expanduser()


def read_token(path: Path | None = None) -> str:
    path = path or token_path()
    try:
        token = path.read_text(encoding="utf-8").strip()
    except OSError as error:
        raise TokenError(f"cannot read the token file {path}: {error.strerror}") from None
    if OAUTH_MARK not in token:
        raise TokenError(f"{path} does not hold a subscription token (no {OAUTH_MARK})")
    return token


def check_token(path: Path) -> None:
    """Raise TokenError unless the file holds a subscription token."""
    read_token(path)


class ShellmodeOptions(PiOptions):
    shellmode: str = Field(description="Git ref of the baseline, or 'worktree'.")
    package: str = Field(description="Host path of the extension tar built by pack.py.")
    endpoint: str | None = Field(default=None, description="Dry runs: base URL replacing Anthropic's.")


class ShellmodePi(Pi):
    options_model = ShellmodeOptions
    options: ShellmodeOptions

    def __init__(self, *args, **kwargs):
        kwargs.setdefault("version", PI_VERSION)
        super().__init__(*args, **kwargs)
        # Harbor's Pi wires MCP through pi-mcp-adapter, which needs Pi < 0.86, and an isolated config dir
        # under /tmp/harbor-pi-agent. Its install() and run() take that path only when self.mcp_servers
        # is non-empty, so emptying it here turns all of it off; configure() writes Pi 1.7's own mcp.json.
        self._task_mcp_servers, self.mcp_servers = list(self.mcp_servers), []
        self._install_env: dict[str, str] = {}

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        # nvm's installer goes under $XDG_CONFIG_HOME when the image sets it, as SWE-rebench's July images do,
        # but Harbor's Pi loads ~/.nvm/nvm.sh. Blanked for the install alone; Pi's run keeps the task's value.
        self._install_env = {"XDG_CONFIG_HOME": ""}
        try:
            await super().install(environment)
        finally:
            self._install_env = {}

    @override
    async def exec_as_agent(self, environment: BaseEnvironment, command: str, env: dict[str, str] | None = None,
                            cwd: str | None = None, timeout_sec: int | None = None):
        return await super().exec_as_agent(environment, command, env={**self._install_env, **(env or {})} or None,
                                           cwd=cwd, timeout_sec=timeout_sec)

    @staticmethod
    @override
    def name() -> str:
        return "pi-shellmode"

    @override
    def to_agent_info(self):
        # One name per arm, so Harbor never merges the arms' stats.
        info = super().to_agent_info()
        return info.model_copy(update={"name": f"pi-shellmode-{self.options.shellmode}"})

    async def _home(self, environment: BaseEnvironment) -> str:
        return (await self.exec_as_agent(environment, command='printf "%s" "$HOME"')).stdout.strip()

    async def _upload_private(self, environment: BaseEnvironment, path: str, content: dict) -> None:
        name = Path(path).name
        await self._upload_config_text(environment, content=json.dumps(content, indent=2) + "\n",
                                       remote_path=path, filename=name)
        await self.exec_as_agent(environment, command=f"chmod 600 {shlex.quote(path)}")

    @override
    async def configure(self, environment: BaseEnvironment) -> None:
        await super().configure(environment)
        token = read_token()
        agent_dir = f"{await self._home(environment)}/.pi/agent"
        await self.exec_as_agent(
            environment, command=f"mkdir -p {shlex.quote(agent_dir)}/extensions && chmod 700 {shlex.quote(agent_dir)}"
        )

        # The extension, unpacked where Pi auto-discovers it (a directory whose package.json names it).
        package = Path(self.options.package)
        staged = f"/tmp/{uuid.uuid4().hex}.tar"
        await environment.upload_file(package, staged)  # upload_dir would rewrite line endings on Windows
        await self.exec_as_root(environment, command=f"chmod 644 {staged}")
        await self.exec_as_agent(
            environment,
            command=f"tar -xf {staged} -C {shlex.quote(agent_dir)}/extensions && rm -f {staged}",
        )
        await self.exec_as_root(environment, command=f"rm -f {staged}")

        await self._upload_private(environment, f"{agent_dir}/auth.json",
                                   {"anthropic": {"type": "api_key", "key": token}})
        if self.options.endpoint:
            await self._upload_private(environment, f"{agent_dir}/models.json",
                                       {"providers": {"anthropic": {"baseUrl": self.options.endpoint}}})
        if self._task_mcp_servers:
            servers = {
                server.name: ({"url": server.url, **({"headers": server.headers} if server.headers else {})}
                              if server.transport != "stdio" else {"command": server.command, "args": server.args})
                for server in self._task_mcp_servers
            }
            await self._upload_private(environment, f"{agent_dir}/mcp.json", {"mcpServers": servers})

    @override
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        await super().run(instruction, environment, context)
        # Harbor copies the agent's logs to the host only after run() returns, so read Pi's event log
        # from the container.
        with tempfile.TemporaryDirectory() as scratch:
            log = Path(scratch) / self._OUTPUT_FILENAME
            await environment.download_file((self.environment_logs_dir / self._OUTPUT_FILENAME).as_posix(), log)
            errors, _ = runs.pi_run([log])
        if errors:
            raise PiRunError(errors[-1][:2000])

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        super().populate_context_post_run(context)
        turns, cache_write = 0, 0
        sessions = sorted((self.logs_dir / self._SESSIONS_DIRECTORY).glob("*.jsonl"))
        for session in sessions:
            for _, event in self._read_events(session):
                message = event.get("message") if event.get("type") == "message" else None
                if isinstance(message, dict) and message.get("role") == "assistant":
                    turns += 1
                    cache_write += self._integer((message.get("usage") or {}).get("cacheWrite"))
        context.metadata = {
            **(context.metadata or {}),
            "turns": turns,
            "cache_write_tokens": cache_write,
            "settings": {
                "pi": self._version,
                "shellmode": self.options.shellmode,
                "package": Path(self.options.package).name,
                # Unset means Pi's default, which a user gets: defaultThinkingLevel "medium" in Pi 1.7.
                "thinking": self.options.reasoning_effort or "pi default (medium)",
                "mcp_servers": [server.name for server in self._task_mcp_servers],
                # mcp.json as `pi mcp add <name> --url <url>` writes it: no exposure key, so codemode.
                "mcp_exposure": "pi default (codemode)" if self._task_mcp_servers else None,
                "endpoint": "stub" if self.options.endpoint else "anthropic",
            },
        }
