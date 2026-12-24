from __future__ import annotations

from .workbuddy_runner import WorkBuddyRunner
from .agy_runner import AntigravityRunner
from .api_runner import MockRunner, OpenAICompatRunner
from .base import AgentRunner
from .claude_code_runner import ClaudeCodeRunner
from .codex_runner import CodexCliRunner

_RUNNERS: dict[str, AgentRunner] = {
    "workbuddy": WorkBuddyRunner(),
    "codex": CodexCliRunner(),
    "antigravity": AntigravityRunner(),
    "claude_code": ClaudeCodeRunner(),
    "openai_compat": OpenAICompatRunner(),
    "mock": MockRunner(),
}


def get_runner(engine: str) -> AgentRunner:
    return _RUNNERS.get(engine, _RUNNERS["codex"])


def set_mock_runner(runner: AgentRunner) -> None:
    _RUNNERS["mock"] = runner
