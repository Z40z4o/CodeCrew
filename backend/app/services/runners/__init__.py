from __future__ import annotations

from .agy_runner import AntigravityRunner
from .api_runner import MockRunner, OpenAICompatRunner
from .base import AgentRunner
from .codex_runner import CodexCliRunner

_RUNNERS: dict[str, AgentRunner] = {
    "codex": CodexCliRunner(),
    "antigravity": AntigravityRunner(),
    "openai_compat": OpenAICompatRunner(),
    "mock": MockRunner(),
}


def get_runner(engine: str) -> AgentRunner:
    return _RUNNERS.get(engine, _RUNNERS["codex"])


def set_mock_runner(runner: AgentRunner) -> None:
    _RUNNERS["mock"] = runner
