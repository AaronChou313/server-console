import hashlib
import hmac
import os
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import devices, docker, host, ssh, terminal
from .runtime import ROOT, binary, config, verify_password

COOKIE = "sc_session"
TTL = 7 * 24 * 3600
GATEWAY_MAX_SKEW = 60
sessions = {}
attempts = {}
DIST = ROOT / "frontend/dist"


def _trusted_gateway_ips():
    raw = os.getenv("SERVER_CONSOLE_TRUSTED_GATEWAY_IPS", "")
    return {ip.strip() for ip in raw.split(",") if ip.strip()}


def _trusted_gateway_secret():
    path = os.getenv("SERVER_CONSOLE_TRUSTED_SECRET_FILE", "").strip()
    if not path:
        return ""
    try:
        return Path(path).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def is_trusted_gateway_peer(connection):
    peers = _trusted_gateway_ips()
    if not peers or not connection.client:
        return False
    addr = connection.client.host or ""
    if addr.startswith("::ffff:"):
        addr = addr[7:]
    return addr in peers


def gateway_identity(connection):
    if not is_trusted_gateway_peer(connection):
        return None
    secret = _trusted_gateway_secret()
    if not secret:
        return None
    headers = connection.headers
    user = headers.get("x-aether-user", "").strip()
    role = headers.get("x-aether-role", "").strip()
    device = headers.get("x-aether-device", "").strip()
    ts_raw = headers.get("x-aether-auth-ts", "").strip()
    sig = headers.get("x-aether-auth-sig", "").strip()
    if not (user and role and device and ts_raw and sig):
        return None
    try:
        ts = int(ts_raw)
    except ValueError:
        return None
    if abs(time.time() - ts) > GATEWAY_MAX_SKEW:
        return None
    expected_host = (os.getenv("SERVER_CONSOLE_TRUSTED_HOST", "").strip() or headers.get("host", "").split(":", 1)[0]).strip().lower()
    if not expected_host:
        return None
    payload = f"{expected_host}\n{user}\n{role}\n{device}\n{ts}".encode("utf-8")
    expected_sig = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_sig, sig):
        return None
    return {"user": user, "role": role, "device": device}


def auth_mode(connection):
    if os.getenv("SERVER_CONSOLE_NO_AUTH") == "1":
        return "no_auth"
    if gateway_identity(connection):
        return "gateway"
    if sessions.get(connection.cookies.get(COOKIE), 0) > time.monotonic():
        return "session"
    return "none"


def authenticated(connection):
    return auth_mode(connection) != "none"


def browser_origin(request):
    scheme = {"wss": "https", "ws": "http"}.get(request.url.scheme, request.url.scheme)
    if is_trusted_gateway_peer(request):
        forwarded = request.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip().lower()
        if forwarded in ("https", "http"):
            scheme = forwarded
    return f"{scheme}://{request.headers['host']}"


def same_origin(connection):
    supplied = connection.headers.get("origin")
    return supplied == browser_origin(connection)


@asynccontextmanager
async def lifespan(_):
    devices.discovery = devices.Discovery()
    devices.discovery.start()
    try:
        yield
    finally:
        await devices.discovery.stop()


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
for module in [host, terminal, docker, ssh, devices]:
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
    mode = auth_mode(request)
    ident = gateway_identity(request) if mode == "gateway" else None
    return {
        "authenticated": mode != "none",
        "configured": bool(config().get("password_hash")),
        "mode": mode,
        "user": ident["user"] if ident else "",
        "device": ident["device"] if ident else "",
    }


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
