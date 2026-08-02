"""TokenTab metadata-only LLM instrumentation."""

from __future__ import annotations

import contextvars
import inspect
import json
import os
import threading
import time
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable

__all__ = ["instrument", "wrap", "task", "normalize_response", "flush"]
__version__ = "1.0.0"

_current_task: contextvars.ContextVar["_TaskState | None"] = contextvars.ContextVar("tokentab_task", default=None)
_pending: set[threading.Thread] = set()
_pending_lock = threading.Lock()


def _get(value: Any, *names: str, default: Any = None) -> Any:
    for name in names:
        if isinstance(value, dict) and name in value:
            return value[name]
        if hasattr(value, name):
            return getattr(value, name)
    return default


def _number(value: Any) -> float:
    try:
        parsed = float(value or 0)
        return parsed if parsed >= 0 else 0
    except (TypeError, ValueError):
        return 0


def _provider(model: str) -> str:
    lowered = model.lower()
    if lowered.startswith("claude"):
        return "anthropic"
    if lowered.startswith("gemini"):
        return "google"
    if lowered.startswith(("gpt", "o", "chatgpt")):
        return "openai"
    return "custom"


def normalize_response(response: Any, request: Any = None, *, provider: str | None = None,
                       project: str = "Unassigned", feature: str | None = None) -> dict[str, Any] | None:
    usage = _get(response, "usage", "usage_metadata", "usageMetadata")
    if usage is None:
        return None
    request = request or {}
    model = str(_get(response, "model", "modelVersion", default=_get(request, "model", default="unknown")))
    input_tokens = _number(_get(usage, "input_tokens", "prompt_tokens", "promptTokenCount"))
    cached_tokens = min(input_tokens, _number(_get(
        _get(usage, "input_tokens_details", "prompt_tokens_details", default={}), "cached_tokens",
        default=_get(usage, "cache_read_input_tokens", "cachedContentTokenCount", "cached_tokens", default=0),
    )))
    output_tokens = _number(_get(usage, "output_tokens", "completion_tokens", "candidatesTokenCount"))
    if _get(usage, "cache_read_input_tokens", "cache_creation_input_tokens") is not None:
        input_tokens += _number(_get(usage, "cache_read_input_tokens")) + _number(_get(usage, "cache_creation_input_tokens"))
    reported_cost = _get(usage, "cost", "cost_usd", default=_get(response, "cost", "cost_usd"))
    try:
        reported_cost = float(reported_cost) if reported_cost is not None else None
    except (TypeError, ValueError):
        reported_cost = None
    return {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "project": project,
        "feature": feature,
        "provider": (provider or _provider(model)).lower(),
        "model": model,
        "requests": 1,
        "input_tokens": round(input_tokens),
        "cached_tokens": round(cached_tokens),
        "output_tokens": round(output_tokens),
        "cost_usd": reported_cost,
        "source": f"python-sdk:{provider or _provider(model)}",
    }


def _post(events: list[dict[str, Any]], options: dict[str, Any]) -> None:
    if not events:
        return
    endpoint = options.get("endpoint") or os.getenv("TOKENTAB_ENDPOINT", "http://127.0.0.1:3737/api/ingest")
    body: Any = events[0] if len(events) == 1 else events
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=float(options.get("timeout", 2))) as response:
            if response.status >= 400:
                raise RuntimeError(f"TokenTab ingestion returned {response.status}")
    except Exception as error:  # instrumentation must not break production by default
        if options.get("strict"):
            raise
        callback = options.get("on_error")
        if callback:
            callback(error)


def _capture(event: dict[str, Any] | None, options: dict[str, Any]) -> None:
    if event is None:
        return
    state = _current_task.get()
    if state is not None:
        for key in ("endpoint", "timeout", "on_error"):
            if not state.options.get(key) and options.get(key):
                state.options[key] = options[key]
        state.events.append(event)
        return
    def send() -> None:
        try:
            _post([event], options)
        finally:
            with _pending_lock:
                _pending.discard(threading.current_thread())
    thread = threading.Thread(target=send, daemon=True)
    with _pending_lock:
        _pending.add(thread)
    thread.start()


def flush(timeout: float | None = None) -> None:
    """Wait for background metadata delivery to finish."""
    with _pending_lock:
        threads = list(_pending)
    for thread in threads:
        thread.join(timeout)


class _Proxy:
    def __init__(self, target: Any, options: dict[str, Any]):
        self._target = target
        self._options = options

    def __getattr__(self, name: str) -> Any:
        child = getattr(self._target, name)
        if not callable(child):
            return child if isinstance(child, (str, int, float, bool, bytes, type(None))) else _Proxy(child, self._options)
        if inspect.iscoroutinefunction(child):
            async def async_call(*args: Any, **kwargs: Any) -> Any:
                response = await child(*args, **kwargs)
                request = kwargs or (args[0] if args else {})
                _capture(normalize_response(response, request, **self._public_options()), self._options)
                return response
            return async_call

        def call(*args: Any, **kwargs: Any) -> Any:
            response = child(*args, **kwargs)
            request = kwargs or (args[0] if args else {})
            _capture(normalize_response(response, request, **self._public_options()), self._options)
            return response
        return call

    def _public_options(self) -> dict[str, Any]:
        return {key: self._options[key] for key in ("provider", "project", "feature") if key in self._options}


def instrument(client: Any, *, project: str = "Unassigned", feature: str | None = None,
               provider: str | None = None, endpoint: str | None = None,
               strict: bool = False, timeout: float = 2,
               on_error: Callable[[Exception], None] | None = None) -> Any:
    """Wrap an SDK client and emit only usage metadata to the local engine."""
    return _Proxy(client, {
        "project": project, "feature": feature, "provider": provider,
        "endpoint": endpoint, "strict": strict, "timeout": timeout, "on_error": on_error,
    })


wrap = instrument


@dataclass
class _TaskState:
    task_id: str
    options: dict[str, Any]
    events: list[dict[str, Any]] = field(default_factory=list)
    started: float = field(default_factory=time.perf_counter)
    token: contextvars.Token | None = None


class task:
    """Context manager that turns instrumented model calls into one task outcome."""

    def __init__(self, task_id: str, *, success: bool = True, attempts: int = 1,
                 tests_passed: bool | None = None, quality: float | None = None,
                 endpoint: str | None = None, strict: bool = False):
        self.state = _TaskState(task_id, {
            "success": success, "attempts": attempts, "tests_passed": tests_passed,
            "quality": quality, "endpoint": endpoint, "strict": strict,
        })

    def __enter__(self) -> "task":
        self.state.token = _current_task.set(self.state)
        return self

    def __exit__(self, error_type: Any, error: Any, traceback: Any) -> bool:
        self._finish(error is None)
        return False

    async def __aenter__(self) -> "task":
        return self.__enter__()

    async def __aexit__(self, error_type: Any, error: Any, traceback: Any) -> bool:
        self._finish(error is None)
        return False

    def _finish(self, completed: bool) -> None:
        if self.state.token is not None:
            _current_task.reset(self.state.token)
        for event in self.state.events:
            event["task"] = self.state.task_id
        if self.state.events:
            self.state.events[0].update({
                "success": bool(completed and self.state.options["success"]),
                "attempts": self.state.options["attempts"],
                "tests_passed": self.state.options["tests_passed"],
                "quality": self.state.options["quality"],
                "duration_ms": round((time.perf_counter() - self.state.started) * 1000),
            })
            _post(self.state.events, self.state.options)
        elif self.state.options["strict"]:
            raise RuntimeError("TokenTab did not observe a model response inside this task")
