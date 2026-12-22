from __future__ import annotations

import os
import time
from typing import Optional

import httpx

from .base import AgentRunner, LogCallback, RunnerRequest, RunnerResult


class OpenAICompatRunner(AgentRunner):
    engine_name = "openai_compat"

    async def run(
        self,
        req: RunnerRequest,
        on_log: Optional[LogCallback] = None,
    ) -> RunnerResult:
        started = time.monotonic()
        base_url = os.environ.get("ACH_OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
        api_key = os.environ.get("ACH_OPENAI_API_KEY", "")
        if not api_key:
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=req.model,
                effort_used=req.reasoning_effort,
                error="未设置 ACH_OPENAI_API_KEY 环境变量，无法调用 OpenAI 兼容接口。",
            )

        model = req.model.strip() or os.environ.get("ACH_OPENAI_DEFAULT_MODEL", "gpt-4o-mini")
        messages = []
        if req.system_prompt:
            messages.append({"role": "system", "content": req.system_prompt})
        messages.append({"role": "user", "content": req.prompt})

        payload: dict = {"model": model, "messages": messages}
        try:
            client_timeout = req.timeout_sec if (req.timeout_sec and req.timeout_sec > 0) else None
            async with httpx.AsyncClient(timeout=client_timeout) as client:
                resp = await client.post(
                    f"{base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json=payload,
                )
                resp.raise_for_status()
                data = resp.json()
            text = data["choices"][0]["message"]["content"]
            usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
            in_tok = int(usage.get("prompt_tokens") or 0)
            out_tok = int(usage.get("completion_tokens") or 0)
            details = usage.get("prompt_tokens_details") if isinstance(usage.get("prompt_tokens_details"), dict) else {}
            cache_tok = int(details.get("cached_tokens") or 0)
            duration_ms = int((time.monotonic() - started) * 1000)
            return RunnerResult(
                ok=True,
                output=text.strip(),
                engine=self.engine_name,
                model_used=model,
                effort_used=req.reasoning_effort,
                duration_ms=duration_ms,
                input_tokens=in_tok,
                output_tokens=out_tok,
                cache_read_tokens=cache_tok,
            )
        except Exception as exc:
            duration_ms = int((time.monotonic() - started) * 1000)
            return RunnerResult(
                ok=False,
                output="",
                engine=self.engine_name,
                model_used=model,
                effort_used=req.reasoning_effort,
                duration_ms=duration_ms,
                error=f"OpenAI 兼容 API 调用失败: {exc}",
            )


class MockRunner(AgentRunner):
    """Deterministic lightweight runner used for automated testing and offline dry-runs."""

    engine_name = "mock"

    def __init__(self, script_fn=None) -> None:
        self.script_fn = script_fn

    async def run(
        self,
        req: RunnerRequest,
        on_log: Optional[LogCallback] = None,
    ) -> RunnerResult:
        if on_log:
            await on_log(f"[mock] running mode={req.mode} effort={req.reasoning_effort}")
        if self.script_fn:
            out = self.script_fn(req)
        elif req.mode == "work":
            out = f"[mock-work] 已完成任务处理 (effort={req.reasoning_effort})。"
        else:
            out = f"[mock-chat] 收到上下文，建议按最小改动推进。(model={req.model or 'default'}, effort={req.reasoning_effort})"
        sid = req.session_id or f"mock-sess-{req.mode}"
        return RunnerResult(
            ok=True,
            output=out,
            logs=f"[mock] completed mode={req.mode} session={sid}",
            engine=self.engine_name,
            model_used=req.model or "mock-fast",
            effort_used=req.reasoning_effort,
            duration_ms=5,
            session_id=sid,
        )
