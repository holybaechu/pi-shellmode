"""Streamable-HTTP MCP server for one task's apps, plus a token-gated admin API.

/mcp            the task's tools, with upstream names, descriptions and schemas
/healthz        liveness for the compose healthcheck
/_ops/state     final world state (needs the token)
/_ops/check     grade posted assertions against the world (needs the token)
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
from pathlib import Path

import mcp.types as types
import uvicorn
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse
from starlette.routing import Route

from world import World

CONFIG = json.loads((Path(__file__).parent / "task.json").read_text(encoding="utf-8"))
WORLD = World(CONFIG["initial_state"], CONFIG["allowed_services"])
TOOLS = [
    types.Tool(name=t["name"], description=t["description"], inputSchema=t["parameters"])
    for t in CONFIG["tools"]
]
TOOL_NAMES = {t.name for t in TOOLS}

server = Server("zapier")


@server.list_tools()
async def list_tools() -> list[types.Tool]:
    return TOOLS


@server.call_tool(validate_input=False)
async def call_tool(name: str, arguments: dict) -> types.CallToolResult:
    if name in TOOL_NAMES:
        text, is_error = WORLD.call(name, arguments)
    else:
        text, is_error = f"Unknown tool: {name}", True
    return types.CallToolResult(content=[types.TextContent(type="text", text=text)], isError=is_error)


sessions = StreamableHTTPSessionManager(app=server)


class McpEndpoint:
    async def __call__(self, scope, receive, send) -> None:
        await sessions.handle_request(scope, receive, send)


def authorized(request: Request) -> bool:
    token = request.headers.get("authorization", "").removeprefix("Bearer ")
    digest = hashlib.sha256(token.encode()).hexdigest()
    return hmac.compare_digest(digest, CONFIG["token_sha256"])


async def healthz(request: Request) -> PlainTextResponse:
    return PlainTextResponse("ok")


async def state(request: Request):
    if not authorized(request):
        return PlainTextResponse("Not Found", status_code=404)
    return JSONResponse(WORLD.dump())


async def check(request: Request):
    if not authorized(request):
        return PlainTextResponse("Not Found", status_code=404)
    result = WORLD.grade((await request.json())["assertions"])
    passed = result["task_completed_correctly"]
    rewards = {"reward": int(passed), "partial_credit": result["partial_credit"], "task_completed_correctly": passed}
    if request.query_params.get("detail"):
        return JSONResponse({**rewards, "assertion_results": result["assertion_results"]})
    return JSONResponse(rewards)


@contextlib.asynccontextmanager
async def lifespan(app: Starlette):
    async with sessions.run():
        yield


app = Starlette(
    routes=[
        Route("/mcp", endpoint=McpEndpoint()),
        Route("/healthz", healthz),
        Route("/_ops/state", state),
        Route("/_ops/check", check, methods=["POST"]),
    ],
    lifespan=lifespan,
)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning")
