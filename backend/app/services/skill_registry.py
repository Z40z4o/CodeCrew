from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import yaml

from ..config import PLUGIN_SCAN_ROOTS, SKILL_SCAN_ROOTS
from ..models import PluginOut, SkillOut

_FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n", re.DOTALL)


@dataclass
class SkillRecord:
    id: str
    name: str
    description: str
    source: str
    plugin_name: str
    path: Path


@dataclass
class PluginRecord:
    id: str
    name: str
    description: str
    path: Path
    skills: list[str]
    mcp_servers: list[str]


def _parse_frontmatter(text: str) -> tuple[dict, str]:
    match = _FRONTMATTER_RE.match(text)
    if not match:
        return {}, text
    try:
        meta = yaml.safe_load(match.group(1)) or {}
        if not isinstance(meta, dict):
            meta = {}
    except Exception:
        meta = {}
    body = text[match.end():]
    return meta, body


class SkillRegistry:
    """Discovers local skills (SKILL.md) and local plugins with progressive disclosure."""

    def __init__(self) -> None:
        self._skills: dict[str, SkillRecord] = {}
        self._plugins: dict[str, PluginRecord] = {}
        self.scan()

    def scan(self, extra_workspace: Optional[str] = None) -> None:
        skills: dict[str, SkillRecord] = {}
        plugins: dict[str, PluginRecord] = {}

        # 1. Standalone skill directories
        roots = list(SKILL_SCAN_ROOTS)
        if extra_workspace:
            ws = Path(extra_workspace)
            for candidate in (ws / ".agents" / "skills", ws / ".agent" / "skills"):
                if candidate.exists():
                    roots.append(("workspace", candidate))

        for source_name, root in roots:
            if not root.exists():
                continue
            for skill_dir in root.iterdir():
                if not skill_dir.is_dir():
                    continue
                skill_file = skill_dir / "SKILL.md"
                if not skill_file.exists():
                    continue
                self._register_skill(skills, skill_file, source=source_name, plugin_name="")

        # 2. Local plugin bundles (~/.gemini/config/plugins/*)
        for source_name, root in PLUGIN_SCAN_ROOTS:
            if not root.exists():
                continue
            for plugin_dir in root.iterdir():
                if not plugin_dir.is_dir():
                    continue
                manifest_path = plugin_dir / "plugin.json"
                plugin_name = plugin_dir.name
                plugin_desc = ""
                if manifest_path.exists():
                    try:
                        manifest = json.loads(manifest_path.read_text(encoding="utf-8", errors="ignore"))
                        plugin_name = manifest.get("name") or plugin_dir.name
                        plugin_desc = manifest.get("description") or ""
                    except Exception:
                        pass

                plugin_skills: list[str] = []
                skills_sub = plugin_dir / "skills"
                if skills_sub.exists():
                    for skill_dir in skills_sub.iterdir():
                        skill_file = skill_dir / "SKILL.md"
                        if skill_dir.is_dir() and skill_file.exists():
                            rec = self._register_skill(
                                skills,
                                skill_file,
                                source=source_name,
                                plugin_name=plugin_name,
                            )
                            if rec:
                                plugin_skills.append(rec.id)

                mcp_servers: list[str] = []
                for mcp_name in ("mcp_config.json", ".mcp.json"):
                    mcp_file = plugin_dir / mcp_name
                    if mcp_file.exists():
                        try:
                            mcp_data = json.loads(mcp_file.read_text(encoding="utf-8", errors="ignore"))
                            servers = mcp_data.get("mcpServers") or mcp_data
                            if isinstance(servers, dict):
                                mcp_servers.extend(list(servers.keys()))
                        except Exception:
                            pass

                plugins[plugin_name] = PluginRecord(
                    id=plugin_name,
                    name=plugin_name,
                    description=plugin_desc.strip()[:240],
                    path=plugin_dir,
                    skills=plugin_skills,
                    mcp_servers=mcp_servers,
                )

        self._skills = skills
        self._plugins = plugins

    def _register_skill(
        self,
        target: dict[str, SkillRecord],
        skill_file: Path,
        source: str,
        plugin_name: str,
    ) -> Optional[SkillRecord]:
        try:
            content = skill_file.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            return None
        meta, _ = _parse_frontmatter(content)
        name = str(meta.get("name") or skill_file.parent.name).strip()
        desc = str(meta.get("description") or "").strip().replace("\n", " ")
        skill_id = f"{plugin_name}:{name}" if plugin_name else name
        # Avoid silent overwrite if same id appears across roots; prefix with source if needed
        if skill_id in target:
            skill_id = f"{source}/{skill_id}"
        rec = SkillRecord(
            id=skill_id,
            name=name,
            description=desc[:260],
            source=source,
            plugin_name=plugin_name,
            path=skill_file,
        )
        target[skill_id] = rec
        return rec

    def list_skills(self) -> list[SkillOut]:
        return [
            SkillOut(
                id=s.id,
                name=s.name,
                description=s.description,
                source=s.source,
                plugin_name=s.plugin_name,
                path=str(s.path),
            )
            for s in sorted(self._skills.values(), key=lambda x: (x.plugin_name, x.name))
        ]

    def list_plugins(self) -> list[PluginOut]:
        return [
            PluginOut(
                id=p.id,
                name=p.name,
                description=p.description,
                path=str(p.path),
                skills=p.skills,
                mcp_servers=p.mcp_servers,
            )
            for p in sorted(self._plugins.values(), key=lambda x: x.name)
        ]

    def get_skill_content(self, skill_id: str, max_chars: int = 8000) -> Optional[str]:
        rec = self._skills.get(skill_id)
        if not rec:
            # fallback lookup by short name
            for item in self._skills.values():
                if item.name == skill_id:
                    rec = item
                    break
        if not rec or not rec.path.exists():
            return None
        text = rec.path.read_text(encoding="utf-8", errors="ignore")
        if len(text) > max_chars:
            return text[:max_chars] + "\n...[truncated]..."
        return text

    def build_prompt_index(
        self,
        enabled_skills: list[str],
        enabled_plugins: list[str],
        explicit_text: str = "",
    ) -> str:
        """Progressive disclosure: inject short index for allowed skills/plugins, full text only when explicitly triggered."""
        allowed_ids: list[str] = []
        for sid in enabled_skills:
            if sid in self._skills and sid not in allowed_ids:
                allowed_ids.append(sid)
        for pid in enabled_plugins:
            plugin = self._plugins.get(pid)
            if plugin:
                for sid in plugin.skills:
                    if sid not in allowed_ids:
                        allowed_ids.append(sid)

        if not allowed_ids and not enabled_plugins:
            return ""

        lines = ["[可用本地技能与插件 (Progressive Disclosure)]"]
        if enabled_plugins:
            lines.append("已启用插件: " + ", ".join(enabled_plugins))
        for sid in allowed_ids[:20]:
            rec = self._skills[sid]
            lines.append(f"- {rec.id}: {rec.description[:120]}")

        # Load full SKILL.md only if explicitly mentioned via @skill:<id> or /<name>
        lower_text = explicit_text.lower()
        loaded_blocks: list[str] = []
        for sid in allowed_ids:
            rec = self._skills[sid]
            if f"@skill:{rec.id.lower()}" in lower_text or f"@skill:{rec.name.lower()}" in lower_text:
                body = self.get_skill_content(sid, max_chars=4500)
                if body:
                    loaded_blocks.append(f"=== SKILL [{rec.id}] ({rec.path}) ===\n{body}")

        if loaded_blocks:
            lines.append("\n[已激活技能全文]")
            lines.extend(loaded_blocks[:2])
        else:
            lines.append("提示: 如需在回答或执行任务中调用某个技能，可读取对应路径或引用 @skill:<id>。")
        return "\n".join(lines)


skill_registry = SkillRegistry()
