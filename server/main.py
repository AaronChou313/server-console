import asyncio
import os
import secrets
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import devices, docker, host, mihomo, mihomo_broker, ssh, terminal
from .runtime import ROOT, binary, config, verify_password

COOKIE = "sc_session"
TTL = 7 * 24 * 3600
sessions = {}
attempts = {}
DIST = ROOT / "frontend/dist"


def authenticated(connection):
    if os.getenv("SERVER_CONSOLE_NO_AUTH") == "1":
        return True
    return sessions.get(connection.cookies.get(COOKIE), 0) > time.monotonic()


def browser_origin(request):
    scheme = {"wss": "https", "ws": "http"}.get(request.url.scheme, request.url.scheme)
    return f"{scheme}://{request.headers['host']}"


def same_origin(connection):
    supplied = connection.headers.get("origin")
    return supplied == browser_origin(connection)


@asynccontextmanager
async def lifespan(_):
    await mihomo.restore()
    devices.discovery = devices.Discovery()
    devices.discovery.start()
    try:
        yield
    finally:
        await asyncio.gather(mihomo.stop(), devices.discovery.stop())


app = FastAPI(title="Server Console", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


class WebAccess:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        kind, path = scope["type"], scope.get("path", "")
        if kind == "websocket":
            connection = Request({**scope, "type": "http"})
            if not authenticated(connection) or not same_origin(connection):
                await send({"type": "websocket.close", "code": 4401})
                return
        elif kind == "http" and path.startswith("/api/"):
            request = Request(scope)
            message = None
            status = 403
            if request.method not in ("GET", "HEAD", "OPTIONS"):
                if request.headers.get("origin") and not same_origin(request):
                    message = "请求来源无效"
                elif request.headers.get("x-server-console") != "1":
                    message = "缺少请求标识"
            public = path in ("/api/auth", "/api/login") or (path == devices.IDENTITY and request.method == "GET")
            if not message and not public and not authenticated(request):
                message, status = "请先登录", 401
            if message:
                await JSONResponse({"detail": message}, status_code=status)(scope, receive, send)
                return
        await self.app(scope, receive, send)


app.add_middleware(WebAccess)
for module in [host, terminal, docker, ssh, mihomo, devices]:
    app.include_router(module.router)


class Login(BaseModel):
    password: str = Field(max_length=256)


def prune_state():
    now = time.monotonic()
    for key, expires in list(sessions.items()):
        if expires <= now:
            sessions.pop(key, None)
    for address, timestamps in list(attempts.items()):
        recent = [at for at in timestamps if now - at < 60]
        if recent:
            attempts[address] = recent
        else:
            attempts.pop(address, None)


@app.get("/api/auth")
def auth_status(request: Request):
    prune_state()
    return {"authenticated": authenticated(request), "configured": bool(config().get("password_hash"))}


@app.post("/api/login")
def login(form: Login, request: Request):
    prune_state()
    if not config().get("password_hash"):
        raise HTTPException(503, "尚未设置管理密码，请在服务器运行 ./console password")
    address = request.client.host if request.client else "local"
    now = time.monotonic()
    recent = attempts.get(address, [])
    if len(recent) >= 8:
        raise HTTPException(429, "登录尝试过多，请一分钟后再试")
    if not verify_password(form.password):
        attempts[address] = [*recent, now]
        raise HTTPException(401, "密码不正确")
    attempts.pop(address, None)
    token = secrets.token_urlsafe(32)
    sessions[token] = now + TTL
    response = JSONResponse({"authenticated": True})
    response.set_cookie(COOKIE, token, max_age=TTL, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https", path="/")
    return response


@app.post("/api/logout")
def logout(request: Request):
    sessions.pop(request.cookies.get(COOKIE), None)
    response = JSONResponse({"authenticated": False})
    response.delete_cookie(COOKIE, path="/")
    return response


@app.get("/api/tools")
def tools():
    et_cli = os.path.isfile(host.EASYTIER_CLI) or bool(binary("easytier-cli"))
    return {
        "zellij": bool(binary("zellij")),
        "easytier": et_cli,
        "docker": bool(binary("docker")),
        "codex": bool(binary("codex")),
        "agy": bool(binary("agy") or os.path.exists("/Applications/Antigravity.app")),
        "tailscale": bool(binary("tailscale")),
        "mihomo": bool(mihomo.executable() or mihomo_broker.socket_path()),
    }


@app.get("/{path:path}")
def frontend(path: str):
    index = DIST / "index.html"
    if not index.exists():
        return JSONResponse({"detail": "前端尚未构建，请运行 ./console build"}, status_code=503)
    candidate = (DIST / path).resolve()
    if path and candidate.is_file() and DIST.resolve() in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
