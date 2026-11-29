"""Atomic, server-side model provider and multimodal capability slot configuration.

Secrets (API keys) stay strictly on the server (mode 0600) and are never echoed
back to the browser in plaintext. Changes to the active `chat` slot hot-reload
the native runtime's ModelClient for subsequent turns.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from .runtime import Runtime
from .settings import ModelSettings, Settings, SubagentLimits

_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")

PROVIDER_PRESETS: list[dict[str, str]] = [
    {
        "id": "magpie",
        "name": "Magpie 统一网关",
        "protocol": "openai-compatible",
        "base_url": "http://127.0.0.1:3425/v1/",
        "hint": "兼容 OpenAI /models 与 Chat Completions",
    },
    {
        "id": "openai",
        "name": "OpenAI Official",
        "protocol": "openai-compatible",
        "base_url": "https://api.openai.com/v1",
        "hint": "GPT-4o / o3 / whisper / text-embedding-3",
    },
    {
        "id": "deepseek",
        "name": "DeepSeek API",
        "protocol": "openai-compatible",
        "base_url": "https://api.deepseek.com/v1",
        "hint": "deepseek-chat / deepseek-reasoner",
    },
    {
        "id": "ollama",
        "name": "本地 Ollama",
        "protocol": "openai-compatible",
        "base_url": "http://127.0.0.1:11434/v1",
        "hint": "本地私有模型（无需真实密钥，填 ollama 即可）",
    },
]


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def mask_api_key(key: str) -> str:
    raw = (key or "").strip()
    if not raw:
        return ""
    if len(raw) <= 8:
        return "*" * len(raw)
    return f"{raw[:4]}••••{raw[-4:]}"


class ProviderPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    protocol: Literal["openai-compatible", "anthropic", "gemini"] = "openai-compatible"
    base_url: str = Field(min_length=1, max_length=500)
    api_key: str | None = Field(default=None, max_length=1000)
    clear_api_key: bool = False
    models: list[str] = Field(default_factory=list, max_length=500)
    enabled: bool = True


class ChatSlotPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str | None = Field(default=None, max_length=64)
    model: str = Field(default="", max_length=200)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)


class VisionSlotPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str | None = Field(default=None, max_length=64)
    model: str = Field(default="", max_length=200)
    image_size: str = Field(default="1024x1024", max_length=40)


class SpeechSlotPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str | None = Field(default=None, max_length=64)
    asr_model: str = Field(default="", max_length=200)
    tts_model: str = Field(default="", max_length=200)
    voice: str = Field(default="alloy", max_length=64)


class EmbeddingSlotPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str | None = Field(default=None, max_length=64)
    model: str = Field(default="", max_length=200)
    dimensions: int | None = Field(default=None, ge=64, le=8192)


class SlotsPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    chat: ChatSlotPayload = Field(default_factory=ChatSlotPayload)
    vision: VisionSlotPayload = Field(default_factory=VisionSlotPayload)
    speech: SpeechSlotPayload = Field(default_factory=SpeechSlotPayload)
    embedding: EmbeddingSlotPayload = Field(default_factory=EmbeddingSlotPayload)


class UpdateModelConfigBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    providers: list[ProviderPayload] = Field(default_factory=list, max_length=50)
    slots: SlotsPayload = Field(default_factory=SlotsPayload)
    # Older clients may omit this field; preserve the saved operational limits.
    subagent_limits: SubagentLimits | None = None


class FetchModelsBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str | None = Field(default=None, max_length=64)
    base_url: str | None = Field(default=None, max_length=500)
    api_key: str | None = Field(default=None, max_length=1000)


class ModelConfigStore:
    """Persists model providers and capability slots next to the Web ledger."""

    def __init__(self, settings: Settings):
        self._settings = settings
        self._path: Path | None = (
            settings.ledger_path.parent / "model_config.json"
            if settings.ledger_path is not None
            else None
        )
        self._state: dict[str, Any] = self._load_or_seed()

    @property
    def editable(self) -> bool:
        return self._path is not None

    def _default_state(self) -> dict[str, Any]:
        providers: list[dict[str, Any]] = []
        chat_slot: dict[str, Any] = {
            "provider_id": None,
            "model": "",
            "temperature": None,
        }
        if self._settings.model is not None:
            m = self._settings.model
            providers.append(
                {
                    "id": "env-default",
                    "name": "环境变量默认服务商",
                    "protocol": "openai-compatible",
                    "base_url": m.base_url,
                    "api_key": m.api_key,
                    "models": [m.name],
                    "enabled": True,
                    "source": "env",
                }
            )
            chat_slot["provider_id"] = "env-default"
            chat_slot["model"] = m.name
        return {
            "version": 2,
            "providers": providers,
            "subagent_limits": self._settings.default_subagent_limits().model_dump(),
            "slots": {
                "chat": chat_slot,
                "vision": {"provider_id": None, "model": "", "image_size": "1024x1024"},
                "speech": {"provider_id": None, "asr_model": "", "tts_model": "", "voice": "alloy"},
                "embedding": {"provider_id": None, "model": "", "dimensions": None},
            },
        }

    def _load_or_seed(self) -> dict[str, Any]:
        base = self._default_state()
        if self._path is None or not self._path.is_file():
            return base
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("providers"), list) and isinstance(raw.get("slots"), dict):
                # Legacy stores seeded finite values without recording user intent.
                # Keep the old values visible for review, but do not silently enforce them.
                # Loading is read-only; the existing atomic save commits v2 on an explicit edit.
                if raw.get("version", 1) == 1:
                    raw["legacy_resource_limits"] = raw.get("subagent_limits", {})
                    raw["subagent_limits"] = base["subagent_limits"]
                    raw["version"] = 2
                # Old saved settings are preserved on disk until the next
                # explicit save, but cannot control generated tokens or timeout.
                for provider in raw["providers"]:
                    if isinstance(provider, dict):
                        provider.pop("timeout_seconds", None)
                chat = raw["slots"].get("chat")
                if isinstance(chat, dict):
                    chat.pop("max_tokens", None)
                if "subagent_limits" in raw:
                    try:
                        raw["subagent_limits"] = SubagentLimits.model_validate(
                            {**base["subagent_limits"], **raw["subagent_limits"]}).model_dump()
                    except (ValueError, TypeError):
                        raw["subagent_limits"] = base["subagent_limits"]
                else:
                    raw["subagent_limits"] = base["subagent_limits"]
                return raw
        except (OSError, ValueError):
            pass
        return base

    def _atomic_write(self, data: dict[str, Any]) -> None:
        if self._path is None:
            raise HTTPException(
                409,
                {
                    "origin": "web",
                    "code": "CONFIG_READ_ONLY",
                    "message": "当前工作台处于只读模式（未配置持久化状态目录），无法保存模型配置。",
                },
            )
        self._path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".model_config-", suffix=".json", dir=str(self._path.parent))
        try:
            os.fchmod(fd, 0o600)
            payload = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            with os.fdopen(fd, "wb") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp, self._path)
        except Exception:
            if os.path.exists(tmp):
                os.unlink(tmp)
            raise

    def public_view(self, active_chat_model: str | None) -> dict[str, Any]:
        providers_out = []
        for p in self._state.get("providers", []):
            key = str(p.get("api_key") or "")
            providers_out.append(
                {
                    "id": p["id"],
                    "name": p["name"],
                    "protocol": p.get("protocol", "openai-compatible"),
                    "base_url": p["base_url"],
                    "has_api_key": bool(key.strip()),
                    "api_key_masked": mask_api_key(key),
                    "models": list(p.get("models") or []),
                    # Keep legacy native profiles visible but non-runnable.
                    "enabled": bool(p.get("enabled", True))
                               and p.get("protocol", "openai-compatible") == "openai-compatible",
                    "source": p.get("source", "user"),
                }
            )
        return {
            "editable": self.editable,
            "runtime_enabled": self._settings.runtime_enabled,
            "active_chat_model": active_chat_model,
            "providers": providers_out,
            "slots": self._state.get("slots", {}),
            "subagent_limits": self.subagent_limits().model_dump(),
            "subagent_limits_schema": SubagentLimits.model_json_schema(),
            "legacy_resource_limits": self._state.get("legacy_resource_limits"),
            "presets": PROVIDER_PRESETS,
        }

    def subagent_limits(self) -> SubagentLimits:
        return SubagentLimits.model_validate(self._state["subagent_limits"])

    def available_models(self) -> list[dict[str, Any]]:
        """Enabled server-configured models safe to expose in everyday task selection."""
        items: list[dict[str, Any]] = []
        seen: set[tuple[str, str]] = set()
        chat_slot = (self._state.get("slots") or {}).get("chat") or {}
        chat_pid = str(chat_slot.get("provider_id") or "")
        chat_model = str(chat_slot.get("model") or "").strip()
        for p in self._state.get("providers", []):
            if not p.get("enabled", True) or p.get("protocol", "openai-compatible") != "openai-compatible":
                continue
            base_url = str(p.get("base_url") or "").strip()
            api_key = str(p.get("api_key") or "").strip()
            if not base_url or not api_key:
                continue
            pid = str(p["id"])
            pname = str(p.get("name") or pid)
            models = list(p.get("models") or [])
            if pid == chat_pid and chat_model and chat_model not in models:
                models.insert(0, chat_model)
            for model_name in models:
                clean = str(model_name).strip()
                if not clean or (pid, clean) in seen:
                    continue
                seen.add((pid, clean))
                item = {"provider_id": pid, "provider_name": pname, "model": clean}
                efforts = self._settings.efforts_for_model(base_url, clean)
                if self._settings.subagents_enabled and efforts:
                    item["reasoning_efforts"] = list(efforts)
                items.append(item)
        return items

    def resolve_model_override(self, provider_id: str, model_name: str) -> ModelSettings:
        """Validate a requested per-run model against enabled server-side configuration."""
        pid = provider_id.strip()
        clean_model = model_name.strip()
        if not pid or not clean_model:
            raise HTTPException(
                422,
                {"origin": "web", "code": "MODEL_OVERRIDE_INVALID", "message": "请选择有效的已配置服务商与模型。"},
            )
        provider = next(
            (p for p in self._state.get("providers", []) if p.get("id") == pid and p.get("enabled", True)),
            None,
        )
        if not provider:
            raise HTTPException(
                422,
                {"origin": "web", "code": "MODEL_PROVIDER_UNAVAILABLE", "message": f"模型服务商 {pid} 未启用或不存在。"},
            )
        if provider.get("protocol", "openai-compatible") != "openai-compatible":
            raise HTTPException(422, {"origin": "web", "code": "MODEL_PROTOCOL_UNSUPPORTED",
                "message": "此服务商是未实现的原生协议，不能使用 OpenAI-compatible 模型调用器。"})
        base_url = str(provider.get("base_url") or "").strip()
        api_key = str(provider.get("api_key") or "").strip()
        if not base_url or not api_key:
            raise HTTPException(
                422,
                {"origin": "web", "code": "MODEL_PROVIDER_INCOMPLETE", "message": f"模型服务商 {pid} 尚未配置完整的地址与密钥。"},
            )
        chat_slot = (self._state.get("slots") or {}).get("chat") or {}
        allowed = set(str(m).strip() for m in (provider.get("models") or []) if str(m).strip())
        if chat_slot.get("provider_id") == pid and str(chat_slot.get("model") or "").strip():
            allowed.add(str(chat_slot["model"]).strip())
        if clean_model not in allowed:
            raise HTTPException(
                422,
                {
                    "origin": "web",
                    "code": "MODEL_NOT_CONFIGURED",
                    "message": f"模型 {clean_model} 不在服务商 {pid} 已授权的模型列表中。",
                },
            )
        return ModelSettings(
            base_url=base_url,
            api_key=api_key,
            name=clean_model,
            provider_id=pid,
            temperature=chat_slot.get("temperature"),
        )

    def resolve_chat_settings(self) -> ModelSettings | None:
        chat = (self._state.get("slots") or {}).get("chat") or {}
        pid = chat.get("provider_id")
        model_name = str(chat.get("model") or "").strip()
        if not pid or not model_name:
            return None
        provider = next(
            (p for p in self._state.get("providers", []) if p.get("id") == pid and p.get("enabled", True)),
            None,
        )
        if not provider or provider.get("protocol", "openai-compatible") != "openai-compatible":
            return None
        base_url = str(provider.get("base_url") or "").strip()
        api_key = str(provider.get("api_key") or "").strip()
        if not base_url or not api_key:
            return None
        return ModelSettings(
            base_url=base_url,
            api_key=api_key,
            name=model_name,
            provider_id=pid,
            temperature=chat.get("temperature"),
        )

    def resolve_provider_credentials(
        self, provider_id: str | None, base_url: str | None, api_key: str | None
    ) -> tuple[str, str]:
        existing = (
            next((p for p in self._state.get("providers", []) if p.get("id") == provider_id), None)
            if provider_id
            else None
        )
        if existing is not None and existing.get("protocol", "openai-compatible") != "openai-compatible":
            raise HTTPException(422, {"origin": "web", "code": "MODEL_PROTOCOL_UNSUPPORTED",
                "message": "原生协议未实现，不能以 OpenAI-compatible /models 查询代替。"})
        resolved_url = (base_url or (existing or {}).get("base_url") or "").strip()
        resolved_key = (
            api_key.strip()
            if api_key is not None and api_key.strip()
            else str((existing or {}).get("api_key") or "").strip()
        )
        return resolved_url, resolved_key

    def update(self, body: UpdateModelConfigBody) -> None:
        existing_by_id = {p["id"]: p for p in self._state.get("providers", [])}
        seen_ids: set[str] = set()
        next_providers: list[dict[str, Any]] = []
        for item in body.providers:
            if not _ID_RE.fullmatch(item.id):
                raise HTTPException(
                    422,
                    {"origin": "web", "code": "INVALID_PROVIDER_ID", "message": f"无效的服务商 ID: {item.id}"},
                )
            if item.id in seen_ids:
                raise HTTPException(
                    422,
                    {"origin": "web", "code": "DUPLICATE_PROVIDER_ID", "message": f"服务商 ID 重复: {item.id}"},
                )
            seen_ids.add(item.id)
            prev = existing_by_id.get(item.id)
            if item.protocol != "openai-compatible":
                # Only preserve old native profiles if disabled, so a historic
                # record can remain inspectable without pretending to be usable.
                if prev is None or prev.get("protocol") != item.protocol or item.enabled:
                    raise HTTPException(422, {"origin": "web", "code": "MODEL_PROTOCOL_UNSUPPORTED",
                        "message": "当前仅支持 OpenAI-compatible；原生 Anthropic/Gemini 尚未实现。"})
            if item.clear_api_key:
                key = ""
            elif item.api_key is not None and item.api_key.strip():
                key = item.api_key.strip()
            else:
                key = str((prev or {}).get("api_key") or "")
            models = list(dict.fromkeys(m.strip() for m in item.models if m.strip()))
            next_providers.append(
                {
                    "id": item.id,
                    "name": item.name.strip(),
                    "protocol": item.protocol,
                    "base_url": item.base_url.strip(),
                    "api_key": key,
                    "models": models,
                    "enabled": item.enabled,
                    "source": (prev or {}).get("source", "user"),
                }
            )
        selected_chat_pid = body.slots.chat.provider_id
        selected_chat = next((p for p in next_providers if p["id"] == selected_chat_pid), None)
        if selected_chat is not None and selected_chat["protocol"] != "openai-compatible":
            raise HTTPException(422, {"origin": "web", "code": "MODEL_PROTOCOL_UNSUPPORTED",
                "message": "默认科研对话不能绑定未实现原生协议的服务商。"})
        limits = self.subagent_limits().model_dump()
        if body.subagent_limits is not None:
            limits.update(body.subagent_limits.model_dump(exclude_unset=True))
        next_state = {
            "version": 2,
            "providers": next_providers,
            "slots": body.slots.model_dump(),
            "subagent_limits": SubagentLimits.model_validate(limits).model_dump(),
            **({"legacy_resource_limits": self._state["legacy_resource_limits"]}
               if "legacy_resource_limits" in self._state else {}),
        }
        self._atomic_write(next_state)
        self._state = next_state

    def reset(self) -> None:
        if self._path is not None and self._path.exists():
            self._path.unlink()
        self._state = self._default_state()


def _fetch_remote_models_sync(base_url: str, api_key: str) -> dict[str, Any]:
    url = base_url.strip().rstrip("/")
    if not (url.startswith("http://") or url.startswith("https://")):
        return {"ok": False, "models": [], "latency_ms": 0, "error": "Base URL 必须以 http:// 或 https:// 开头"}
    target = f"{url}/models"
    headers = {"Accept": "application/json"}
    if api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    req = urllib.request.Request(target, headers=headers, method="GET")
    started = time.monotonic()
    try:
        # User-invoked discovery; no Web-imposed wall-clock deadline.
        with urllib.request.urlopen(req) as resp:
            status_code = getattr(resp, "status", 200)
            raw_body = resp.read().decode("utf-8", errors="replace")
        latency_ms = int((time.monotonic() - started) * 1000)
        if status_code >= 400:
            return {
                "ok": False,
                "models": [],
                "latency_ms": latency_ms,
                "error": f"远端返回 HTTP {status_code}",
            }
        data = json.loads(raw_body)
        raw_items = data.get("data") if isinstance(data, dict) else data
        models: list[str] = []
        if isinstance(raw_items, list):
            for entry in raw_items:
                if isinstance(entry, dict) and isinstance(entry.get("id"), str):
                    models.append(entry["id"])
                elif isinstance(entry, str):
                    models.append(entry)
        models = sorted(dict.fromkeys(models))
        return {"ok": True, "models": models, "latency_ms": latency_ms, "error": None}
    except urllib.error.HTTPError as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        return {
            "ok": False,
            "models": [],
            "latency_ms": latency_ms,
            "error": f"远端返回 HTTP {exc.code}",
        }
    except Exception as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        return {
            "ok": False,
            "models": [],
            "latency_ms": latency_ms,
            "error": f"连接失败（{type(exc).__name__}）",
        }


async def fetch_remote_models(base_url: str, api_key: str) -> dict[str, Any]:
    return await asyncio.to_thread(_fetch_remote_models_sync, base_url, api_key)


def create_model_settings_router(store: ModelConfigStore, runtime: Runtime | None) -> APIRouter:
    router = APIRouter(prefix="/api/settings/models", dependencies=[Depends(_no_store)])

    def active_model_name() -> str | None:
        if runtime is not None:
            return runtime.model.settings.name
        return None

    @router.get("")
    def get_model_config():
        return store.public_view(active_model_name())

    @router.put("")
    def save_model_config(body: UpdateModelConfigBody):
        store.update(body)
        applied_chat = False
        if runtime is not None:
            resolved = store.resolve_chat_settings()
            if resolved is not None:
                runtime.model.reconfigure(resolved)
                applied_chat = True
        view = store.public_view(active_model_name())
        view["applied_chat"] = applied_chat
        return view

    @router.post("/fetch-models")
    async def fetch_models(body: FetchModelsBody):
        url, key = store.resolve_provider_credentials(body.provider_id, body.base_url, body.api_key)
        if not url:
            raise HTTPException(
                422, {"origin": "web", "code": "BASE_URL_REQUIRED", "message": "请先填写 Base URL"}
            )
        return await fetch_remote_models(url, key)

    @router.post("/reset")
    def reset_model_config():
        store.reset()
        if runtime is not None:
            resolved = store.resolve_chat_settings()
            if resolved is not None:
                runtime.model.reconfigure(resolved)
        return store.public_view(active_model_name())

    return router
