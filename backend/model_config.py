"""Role-scoped model endpoint configuration with safe fallback to legacy vars."""

from dataclasses import dataclass, field
import os
from pathlib import Path
import re
import sys
from typing import Any, Literal

import httpx

ModelRole = Literal["dialogue", "intent", "review"]
_FENCE = re.compile(r"```(?:json)?\s*\n(.*?)\n\s*```", re.DOTALL | re.IGNORECASE)


def load_local_dotenv(path: Path | None = None) -> None:
    """Load key=value pairs from local .env into os.environ without overriding existing vars."""
    target = path or (Path(__file__).resolve().parent.parent / ".env")
    if not target.is_file():
        return
    for raw_line in target.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip("'\"")
        if key and value:
            os.environ.setdefault(key, value)


def autoload_dotenv_unless_testing() -> None:
    if "unittest" not in sys.modules:
        load_local_dotenv()


@dataclass(frozen=True)
class ModelEndpoint:
    role: ModelRole
    url: str = field(repr=False)
    api_key: str = field(repr=False)
    model: str
    host: str


def _env(name: str) -> str:
    return os.environ.get(name, "").strip()


def resolve_model(role: ModelRole, *, fallback_to_default: bool = True) -> ModelEndpoint | None:
    """Resolve URL/KEY/NAME for a specific role, optionally falling back to EGGHERO_REHEARSAL_MODEL_*."""
    prefix = f"EGGHERO_{role.upper()}_MODEL"
    url = _env(f"{prefix}_URL")
    key = _env(f"{prefix}_KEY")
    model = _env(f"{prefix}_NAME")
    if fallback_to_default:
        url = url or _env("EGGHERO_REHEARSAL_MODEL_URL")
        key = key or _env("EGGHERO_REHEARSAL_MODEL_KEY")
        model = model or _env("EGGHERO_REHEARSAL_MODEL_NAME")
    if not (url and key and model):
        return None
    try:
        parsed = httpx.URL(url)
    except httpx.InvalidURL:
        return None
    if parsed.scheme != "https" or not parsed.host:
        return None
    return ModelEndpoint(role=role, url=url, api_key=key, model=model, host=parsed.host.lower())


def apply_provider_options(payload: dict[str, Any], endpoint: ModelEndpoint, *, json_mode: bool = True) -> None:
    """Apply provider-specific knobs without breaking Huawei Cloud MaaS endpoints."""
    if endpoint.host == "api.modelarts-maas.com":
        if endpoint.model.lower() in {"openpangu-2.0-flash", "deepseek-v4.1-flash-1017"}:
            if httpx.URL(endpoint.url).path.startswith("/v2/"):
                payload["thinking"] = {"type": "disabled"}
            else:
                payload["chat_template_kwargs"] = {"thinking": False}
    elif json_mode:
        payload["response_format"] = {"type": "json_object"}


def strip_code_fence(text: str) -> str:
    cleaned = text.strip()
    match = _FENCE.fullmatch(cleaned)
    return match.group(1).strip() if match else cleaned


def direct_http_client(*, follow_redirects: bool = False) -> httpx.AsyncClient:
    """Create an AsyncClient bypassing local system VPN/proxies (e.g. Clash) for Huawei Cloud HTTPS calls."""
    return httpx.AsyncClient(
        follow_redirects=follow_redirects,
        trust_env=False,
        timeout=httpx.Timeout(22.0, connect=9.0),
    )
