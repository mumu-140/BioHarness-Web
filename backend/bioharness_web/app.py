from __future__ import annotations

import base64
import hashlib
import hmac
import os
import threading
import time
from contextlib import asynccontextmanager
from html.parser import HTMLParser
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from . import __version__
from .auth_password import (
    SESSION_LIFETIME_SECONDS, make_session_cookie, valid_session_cookie, verify_password,
)
from .api import create_router, create_runtime_router
from .bff import (
    create_bff_router,
    create_homepage_router,
    create_w3_projects_router,
    create_w6_runner_router,
)
from .cli import CliRunner
from .core import CoreHost
from .ledger import Ledger
from .project_directories import ProjectDirectories, restore_connections
from .model_config import ModelConfigStore, create_model_settings_router
from .provider import ModelClient
from .runtime import Runtime
from .settings import Settings, WorkspaceUnavailable
from .sources import Sources

SESSION_COOKIE = "bhweb_session"

_STATIC_ASSET_EXTENSIONS = frozenset({
    ".js", ".mjs", ".cjs", ".css", ".map",
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp", ".avif",
    ".woff", ".woff2", ".ttf", ".otf", ".eot",
    ".mp3", ".wav", ".ogg", ".wasm",
    ".json", ".webmanifest", ".txt", ".xml", ".pdf",
})


class _InlineScriptExtractor(HTMLParser):
    """Collects raw inline <script> text so CSP can allowlist exact SHA-256 digests."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.scripts: list[str] = []
        self._capture = False
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "script":
            return
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if "src" in attr_map:
            return
        script_type = attr_map.get("type", "").strip().lower()
        if script_type in ("", "text/javascript", "application/javascript", "module"):
            self._capture = True
            self._buf = []

    def handle_data(self, data: str) -> None:
        if self._capture:
            self._buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "script" and self._capture:
            body = "".join(self._buf)
            if body:
                self.scripts.append(body)
            self._capture = False
            self._buf = []


def _inline_script_hashes(index_html: Path | None) -> list[str]:
    if index_html is None or not index_html.is_file():
        return []
    parser = _InlineScriptExtractor()
    parser.feed(index_html.read_text(encoding="utf-8", errors="replace"))
    seen: list[str] = []
    for body in parser.scripts:
        digest = base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode("ascii")
        token = f"'sha256-{digest}'"
        if token not in seen:
            seen.append(token)
    return seen


def _make_csp_provider(index_html: Path | None):
    cached: dict[str, object] = {"sig": None, "csp": None}

    def get_csp() -> str:
        sig = None
        if index_html is not None:
            try:
                st = index_html.stat()
                sig = (st.st_mtime_ns, st.st_size)
            except OSError:
                sig = None
        if cached["csp"] is not None and cached["sig"] == sig:
            return cached["csp"]  # type: ignore[return-value]
        hashes = _inline_script_hashes(index_html) if sig is not None else []
        script_src = " ".join(["'self'", *hashes])
        csp = (
            f"default-src 'self'; "
            f"script-src {script_src}; "
            f"style-src 'self' 'unsafe-inline'; "
            f"img-src 'self' data: blob:; "
            f"font-src 'self' data:; "
            f"media-src 'self' data: blob:; "
            f"connect-src 'self'; "
            f"worker-src 'self' blob:; "
            f"frame-src 'self'; "
            f"frame-ancestors 'self'; "
            f"object-src 'none'; "
            f"base-uri 'self'; "
            f"form-action 'self'"
        )
        cached["sig"] = sig
        cached["csp"] = csp
        return csp

    return get_csp


def _session_value(token: str) -> str:
    """What the browser keeps instead of the access token itself."""
    return hmac.new(token.encode(), b"bioharness-web-session-v1", hashlib.sha256).hexdigest()


def _same(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode(), right.encode())


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Legacy token login is accepted only when a Web account is not configured.
    token: str | None = Field(default=None, max_length=1000)
    username: str | None = Field(default=None, max_length=120)
    password: str | None = Field(default=None, max_length=1000)


def _resolve_static_dir(value: str | Path | None) -> Path | None:
    raw = value if value is not None else os.environ.get("BIOHARNESS_WEB_STATIC_DIR", "").strip()
    if not raw:
        return None
    candidate = Path(raw)
    return candidate if candidate.is_dir() else None


def create_app(
    settings: Settings | None = None,
    *,
    sources: Sources | None = None,
    static_dir: str | Path | None = None,
) -> FastAPI:
    settings = settings or Settings.from_env()
    ledger: Ledger | None = None
    if settings.runtime_enabled:
        ledger = Ledger(settings.ledger_path)  # type: ignore[arg-type]
        # Connections are host metadata; requests remain solely in Core.
        settings = restore_connections(settings, ledger)
    runner = CliRunner(timeout_seconds=settings.tool_timeout_seconds,
                       env_passthrough=settings.tool_env_passthrough,
                       core_cli=settings.core_cli)
    if sources is None:
        sources = Sources(settings, runner)
    elif settings.import_roots:
        raise ValueError("Directory import requires the standard public Sources adapter")
    model_store = ModelConfigStore(settings)
    runtime: Runtime | None = None
    if ledger is not None:
        ledger.recover()  # no blind replay of Core or side-effecting operations
        effective_model = model_store.resolve_chat_settings() or settings.model
        runtime = Runtime(settings, ledger, CoreHost(settings, runner),
                          ModelClient(effective_model), sources)  # type: ignore[arg-type]
    session = _session_value(settings.access_token)
    account_login_enabled = settings.login_username is not None
    # Authentication throttling is separate from scientific-run resource policy.
    failed_logins: dict[str, list[float]] = {}
    login_lock = threading.Lock()

    def session_cookie_valid(value: str) -> bool:
        if account_login_enabled:
            return valid_session_cookie(value, settings.access_token, settings.login_password_hash or "")
        return _same(value, session)

    def require_session(request: Request) -> None:
        header = request.headers.get("authorization", "")
        if header.startswith("Bearer ") and _same(header[7:], settings.access_token):
            return
        if session_cookie_valid(request.cookies.get(SESSION_COOKIE, "")):
            return
        raise HTTPException(401, {"origin": "web", "code": "UNAUTHENTICATED",
                                  "message": "sign in to the research workspace"})

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        if runtime is not None:
            await runtime.close()
            runtime.ledger.close()

    app = FastAPI(title="BioHarness Research Workspace", version=__version__, lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.runtime = runtime
    app.state.project_directories = ProjectDirectories(settings, ledger) if (
        runtime is not None and settings.import_roots and ledger is not None) else None

    @app.exception_handler(WorkspaceUnavailable)
    async def unavailable_workspace(_request: Request, _error: WorkspaceUnavailable):
        return JSONResponse(status_code=503, headers={"Cache-Control": "no-store"},
                            content={"detail": {"origin": "web", "code": "WORKSPACE_UNAVAILABLE",
                                                "message": "The selected project directory is unavailable"}})

    resolved_static_dir = _resolve_static_dir(static_dir)
    static_root = resolved_static_dir.resolve() if resolved_static_dir is not None else None
    index_file = (static_root / "index.html") if static_root is not None else None
    get_csp = _make_csp_provider(index_file)

    _PDFJS_CSP = (
        "default-src 'none'; "
        "script-src 'self' 'wasm-unsafe-eval'; "
        "worker-src 'self' blob:; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' blob: data:; "
        "font-src 'self' data:; "
        "connect-src 'self' blob: data:; "
        "frame-ancestors 'self'; "
        "object-src 'none'; "
        "base-uri 'none'; "
        "form-action 'none'"
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        from .settings import active_resource_limits
        token = active_resource_limits.set(model_store.subagent_limits())
        try:
            response = await call_next(request)
        finally:
            active_resource_limits.reset(token)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        csp = _PDFJS_CSP if request.url.path.startswith("/pdfjs/") else get_csp()
        response.headers.setdefault("Content-Security-Policy", csp)
        return response

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    @app.post("/api/session", status_code=204)
    def sign_in(login: Login, request: Request, response: Response):
        client_ip = request.client.host if request.client is not None else "unknown"
        now = time.monotonic()
        with login_lock:
            prior = [timestamp for timestamp in failed_logins.get(client_ip, [])
                     if now - timestamp < 90]
            failed_logins[client_ip] = prior
            if len(prior) >= 12:
                raise HTTPException(429, {"origin": "web", "code": "LOGIN_RATE_LIMITED",
                                          "message": "Too many login attempts"})
        if account_login_enabled:
            # Hash verification still runs if the username is wrong, preventing
            # a timing distinction between nonexistent and existing accounts.
            password_ok = verify_password(login.password or "", settings.login_password_hash or "")
            username_ok = _same(login.username or "", settings.login_username or "")
            accepted = bool(username_ok and password_ok and login.token is None)
        else:
            accepted = login.token is not None and _same(login.token, settings.access_token)
        if not accepted:
            with login_lock:
                failed_logins[client_ip].append(now)
            raise HTTPException(401, {"origin": "web", "code": "UNAUTHENTICATED",
                                      "message": "Invalid username or password" if account_login_enabled
                                      else "access token not accepted"})
        with login_lock:
            failed_logins.pop(client_ip, None)
        browser_session = (
            make_session_cookie(settings.access_token, settings.login_password_hash or "")
            if account_login_enabled else session
        )
        response.set_cookie(
            SESSION_COOKIE, browser_session, httponly=True, samesite="strict",
            secure=request.url.scheme == "https", path="/",
            max_age=SESSION_LIFETIME_SECONDS if account_login_enabled else None,
        )
        response.headers["Cache-Control"] = "no-store"

    # W1 read adapters over the public owner interfaces (GET only).
    app.include_router(create_bff_router(settings, runner),
                       dependencies=[Depends(require_session)])
    # Homepage thin owner adapters (Projects display metadata + read-only Receptor probe).
    app.include_router(create_homepage_router(settings),
                       dependencies=[Depends(require_session)])
    # W3 Projects thin write adapters (child cells, T3/handoff, record links, capability refs, LINK_PENDING reconcile).
    app.include_router(create_w3_projects_router(),
                       dependencies=[Depends(require_session)])
    # W6 Receptor thin proxy routes (start, continue, status, interrupt, events SSE, ledger, sources).
    app.include_router(create_w6_runner_router(settings),
                       dependencies=[Depends(require_session)])
    app.include_router(create_router(sources, settings, runtime, model_store,
                                     app.state.project_directories),
                       dependencies=[Depends(require_session)])
    # The optional local operator UI is not part of the model/tool surface.
    from .local_manager import create_local_manager_router
    app.include_router(create_local_manager_router(settings),
                       dependencies=[Depends(require_session)])
    app.include_router(create_model_settings_router(model_store, runtime),
                       dependencies=[Depends(require_session)])
    if runtime is not None:
        app.include_router(create_runtime_router(runtime, settings, model_store),
                           dependencies=[Depends(require_session)])

    @app.get("/api", include_in_schema=False)
    @app.get("/api/{rest:path}", include_in_schema=False)
    def unknown_api_path(rest: str = ""):
        # Nothing under /api is ever answered from the static frontend directory.
        raise HTTPException(404, {"origin": "web", "code": "NOT_FOUND", "message": "no such API path"})

    if static_root is not None and index_file is not None:
        @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
        def serve_frontend(full_path: str):
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(404, {"origin": "web", "code": "NOT_FOUND",
                                          "message": "no such API path"})
            cleaned = full_path.lstrip("/")
            if "\x00" in cleaned:
                raise HTTPException(404, {"origin": "web", "code": "NOT_FOUND",
                                          "message": "not found"})
            if cleaned:
                candidate = (static_root / cleaned).resolve()
                if not candidate.is_relative_to(static_root):
                    raise HTTPException(404, {"origin": "web", "code": "NOT_FOUND",
                                              "message": "not found"})
                if candidate.is_file():
                    headers = {"Cache-Control": "no-cache"} if candidate == index_file else {}
                    return FileResponse(candidate, headers=headers)
                if cleaned.startswith(("assets/", "pdfjs/")) or Path(cleaned).suffix.lower() in _STATIC_ASSET_EXTENSIONS:
                    raise HTTPException(404, {"origin": "web", "code": "NOT_FOUND",
                                              "message": "asset not found"})
            if not index_file.is_file():
                raise HTTPException(404, {"origin": "web", "code": "NOT_FOUND",
                                          "message": "frontend not built"})
            return FileResponse(index_file, media_type="text/html; charset=utf-8",
                                headers={"Cache-Control": "no-cache"})

    return app
