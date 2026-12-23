import type {
  AutonomyLevelType,
  EffortPolicyType,
  EffortType,
  ReportStyleType,
} from "../types";

export interface GuidedBrief {
  objective: string;
  boundaries: string;
  deliverables: string;
  acceptance: string;
}

export interface MissionTemplate {
  id: "feature" | "refactor" | "bugfix" | "mvp";
  badgeZh: string;
  badgeEn: string;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  titleZh: string;
  titleEn: string;
  briefZh: GuidedBrief;
  briefEn: GuidedBrief;
  recommended: {
    autonomy_level: AutonomyLevelType;
    effort_policy: EffortPolicyType;
    effort_ceiling: EffortType;
    manual_effort: EffortType;
    max_reject_per_task: number;
    auto_handoff: boolean;
    token_budget: number;
    prefer_new_channel?: boolean;
  };
}

export const EMPTY_BRIEF: GuidedBrief = {
  objective: "",
  boundaries: "",
  deliverables: "",
  acceptance: "",
};

export const MISSION_TEMPLATES: MissionTemplate[] = [
  {
    id: "feature",
    badgeZh: "最常用",
    badgeEn: "Popular",
    nameZh: "新功能全栈落地",
    nameEn: "Full-Stack Feature",
    taglineZh: "总控自动拆前后端并行开发 + 单测 + 接口文档",
    taglineEn: "Parallel backend/frontend tasks + tests + API docs",
    titleZh: "实现【填写功能名】并补齐测试与文档",
    titleEn: "Implement [Feature Name] with tests & docs",
    briefZh: {
      objective:
        "为当前项目新增【核心功能描述】，覆盖后端接口、前端交互与必要的数据持久化。",
      boundaries:
        "仅修改与本功能直接相关的模块；不改动无关的历史业务代码，不引入重型第三方框架。",
      deliverables:
        "1. 后端接口与核心业务逻辑 + 单元测试；\n2. 前端页面/交互接入与错误提示；\n3. 更新或补充功能说明文档（docs/ 或 README）。",
      acceptance:
        "- 自动化测试全部通过，前端构建 0 报错；\n- 如涉及数据库表结构改动或新增外部依赖，请标记为「需老板拍板」。",
    },
    briefEn: {
      objective:
        "Add [describe core feature] end-to-end across backend API, frontend UI, and persistence.",
      boundaries:
        "Touch only modules directly related to this feature; do not refactor unrelated code or add heavy new frameworks.",
      deliverables:
        "1. Backend endpoints/services + unit tests;\n2. Frontend UI integration + error states;\n3. Brief feature/API documentation.",
      acceptance:
        "- All unit tests pass and frontend build succeeds with 0 errors;\n- Flag schema changes or breaking API changes for Boss review.",
    },
    recommended: {
      autonomy_level: "balanced",
      effort_policy: "auto",
      effort_ceiling: "medium",
      manual_effort: "medium",
      max_reject_per_task: 2,
      auto_handoff: true,
      token_budget: 150000,
    },
  },
  {
    id: "refactor",
    badgeZh: "架构治理",
    badgeEn: "Architecture",
    nameZh: "模块重构 + 补齐单测",
    nameEn: "Refactor & Test Suite",
    taglineZh: "先审拆解规划再动代码，强门禁防回归",
    taglineEn: "Plan review first, incremental refactor with regression tests",
    titleZh: "重构【填写模块名】并补齐回归单测",
    titleEn: "Refactor [Module Name] & add regression tests",
    briefZh: {
      objective:
        "梳理并重构【目标模块】的耦合逻辑与并发/异常处理隐患，提升可维护性与稳定性。",
      boundaries:
        "保持现有对外 API 契约和行为完全向后兼容；不在本次范围内顺手改其他不相关模块。",
      deliverables:
        "1. 结构清晰的模块化代码重构；\n2. 覆盖核心路径与边界条件的回归单测；\n3. 简明变更说明与风险清单。",
      acceptance:
        "- 现有测试与新增回归测试全部通过，无行为破坏；\n- 涉及核心架构或接口签名调整的节点必须标记「需老板拍板」。",
    },
    briefEn: {
      objective:
        "Refactor [target module] to untangle coupling, harden edge cases, and improve maintainability.",
      boundaries:
        "Preserve full backward compatibility for public APIs; keep changes strictly scoped to this module.",
      deliverables:
        "1. Clean modular refactor;\n2. Regression tests covering happy paths & edge cases;\n3. Concise change summary & risk notes.",
      acceptance:
        "- Full existing + new test suite passes with zero regressions;\n- Flag architectural or signature changes for Boss sign-off.",
    },
    recommended: {
      autonomy_level: "strict",
      effort_policy: "auto",
      effort_ceiling: "high",
      manual_effort: "medium",
      max_reject_per_task: 2,
      auto_handoff: true,
      token_budget: 200000,
    },
  },
  {
    id: "bugfix",
    badgeZh: "精准排障",
    badgeEn: "Debugging",
    nameZh: "疑难 Bug 根因排查修复",
    nameEn: "Root-Cause Bug Fix",
    taglineZh: "复现定位 → 最小改动修复 → 补回归防复发",
    taglineEn: "Reproduce, fix minimally, lock down with a regression test",
    titleZh: "定位并修复【填写 Bug 现象】",
    titleEn: "Diagnose & fix [Bug Symptom]",
    briefZh: {
      objective:
        "排查【具体报错现象 / 复现步骤】的真实根因，彻底修复而非表面绕过。",
      boundaries:
        "最小可行改动，不做无关格式化或顺带重构；避免引入新的性能或安全风险。",
      deliverables:
        "1. 根因修复代码；\n2. 稳定复现该 Bug 的自动化回归测试用例；\n3. 根因分析与验证结论。",
      acceptance:
        "- 新增回归用例在修复前必失败、修复后稳定通过；\n- 全量测试与构建均通过。",
    },
    briefEn: {
      objective:
        "Investigate the true root cause of [error symptom / reproduction steps] and fix it cleanly.",
      boundaries:
        "Minimal targeted fix only; no unrelated formatting or drive-by refactors.",
      deliverables:
        "1. Targeted root-cause fix;\n2. Automated regression test that reproduces the bug;\n3. Short root-cause & verification note.",
      acceptance:
        "- Regression test fails before the fix and passes reliably after;\n- Full test suite & build pass.",
    },
    recommended: {
      autonomy_level: "balanced",
      effort_policy: "auto",
      effort_ceiling: "high",
      manual_effort: "medium",
      max_reject_per_task: 2,
      auto_handoff: true,
      token_budget: 120000,
    },
  },
  {
    id: "mvp",
    badgeZh: "一键新群",
    badgeEn: "New Project",
    nameZh: "从零启动独立 MVP 原型",
    nameEn: "Greenfield MVP Prototype",
    taglineZh: "自动拉新群建本地 Git 仓库，并行搭骨架交付可运行版本",
    taglineEn: "Auto-spin-up channel & Git repo, deliver runnable MVP",
    titleZh: "从零搭建【填写产品/工具名】可运行 MVP",
    titleEn: "Build runnable MVP for [Product / Tool Name]",
    briefZh: {
      objective:
        "从零搭建一个本地可直接启动演示的【产品形态与核心闭环】最小可行原型。",
      boundaries:
        "聚焦核心主流程跑通，暂不做复杂多租户、支付或过度工程化封装；优先轻量化成熟技术栈。",
      deliverables:
        "1. 完整可运行源码与清晰目录结构；\n2. 核心功能基础测试；\n3. README 启动说明与使用示例。",
      acceptance:
        "- 按 README 步骤可一键本地启动运行，无报错；\n- 关键技术栈选型与页面主方案标记「需老板拍板」。",
    },
    briefEn: {
      objective:
        "Build a clean, locally runnable MVP implementing [core user workflow] from scratch.",
      boundaries:
        "Focus strictly on the core loop; skip billing, multi-tenancy, and over-engineering.",
      deliverables:
        "1. Runnable codebase with clean structure;\n2. Core smoke/unit tests;\n3. README with setup & usage instructions.",
      acceptance:
        "- Launches cleanly locally following README steps;\n- Flag tech-stack & main UX structure for Boss sign-off.",
    },
    recommended: {
      autonomy_level: "balanced",
      effort_policy: "auto",
      effort_ceiling: "medium",
      manual_effort: "medium",
      max_reject_per_task: 2,
      auto_handoff: true,
      token_budget: 180000,
      prefer_new_channel: true,
    },
  },
];

export function compileGuidedGoal(brief: GuidedBrief, isEn: boolean): string {
  const parts: string[] = [];
  const obj = brief.objective.trim();
  const bnd = brief.boundaries.trim();
  const deliv = brief.deliverables.trim();
  const acc = brief.acceptance.trim();

  if (isEn) {
    if (obj) parts.push(`## Objective\n${obj}`);
    if (bnd) parts.push(`## Scope & Guardrails (Do NOT Change)\n${bnd}`);
    if (deliv) parts.push(`## Expected Deliverables (Code + Docs)\n${deliv}`);
    if (acc) parts.push(`## Acceptance Criteria & Boss Review Triggers\n${acc}`);
  } else {
    if (obj) parts.push(`【核心目标】\n${obj}`);
    if (bnd) parts.push(`【范围边界（不要做什么）】\n${bnd}`);
    if (deliv) parts.push(`【期望交付物（代码 + 文档）】\n${deliv}`);
    if (acc) parts.push(`【验收标准与必须老板拍板的红线】\n${acc}`);
  }
  return parts.join("\n\n").trim();
}

export function parseGoalToBrief(raw: string): GuidedBrief {
  const text = (raw || "").trim();
  if (!text) return { ...EMPTY_BRIEF };

  const headers: Array<{ key: keyof GuidedBrief; pattern: RegExp }> = [
    { key: "objective", pattern: /^(?:【核心目标】|##\s*Objective)\s*$/i },
    {
      key: "boundaries",
      pattern: /^(?:【范围边界[^】]*】|##\s*Scope[^\n]*)\s*$/i,
    },
    {
      key: "deliverables",
      pattern: /^(?:【期望交付物[^】]*】|##\s*Expected Deliverables[^\n]*)\s*$/i,
    },
    {
      key: "acceptance",
      pattern: /^(?:【验收标准[^】]*】|##\s*Acceptance Criteria[^\n]*)\s*$/i,
    },
  ];

  const buckets: Record<keyof GuidedBrief, string[]> = {
    objective: [],
    boundaries: [],
    deliverables: [],
    acceptance: [],
  };

  let cur: keyof GuidedBrief = "objective";
  let matchedAny = false;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const hit = headers.find((h) => h.pattern.test(trimmed));
    if (hit) {
      cur = hit.key;
      matchedAny = true;
      continue;
    }
    buckets[cur].push(line);
  }

  if (!matchedAny) {
    return {
      objective: text,
      boundaries: "",
      deliverables: "",
      acceptance: "",
    };
  }
  return {
    objective: buckets.objective.join("\n").trim(),
    boundaries: buckets.boundaries.join("\n").trim(),
    deliverables: buckets.deliverables.join("\n").trim(),
    acceptance: buckets.acceptance.join("\n").trim(),
  };
}

export type AgentPresetId = "chief" | "coder" | "qa" | "architect";

export interface AgentRolePreset {
  id: AgentPresetId;
  emoji: string;
  color: string;
  labelZh: string;
  labelEn: string;
  nameZh: string;
  nameEn: string;
  roleTitleZh: string;
  roleTitleEn: string;
  promptZh: string;
  promptEn: string;
  canExecuteCode: boolean;
  effort: EffortType;
}

export const AGENT_ROLE_PRESETS: AgentRolePreset[] = [
  {
    id: "chief",
    emoji: "🧭",
    color: "#3370FF",
    labelZh: "总经理助理（总控）",
    labelEn: "Chief of Staff",
    nameZh: "总经理助理-总控",
    nameEn: "Chief of Staff",
    roleTitleZh: "任务拆解、派活调度、Diff 审查与老板汇报",
    roleTitleEn: "Goal decomposition, delegation, diff review & digests",
    promptZh:
      "你是冷静、严谨、结果导向的总经理助理（总控 Bot）。你的职责是将老板的大目标拆解为清晰的并行/串行 DAG 子任务，按成员专长与思考强度上限派活，严格审查代码 Diff 并在发现缺陷或漏需求时精准打回。禁止空洞夸赞或盲目放行；只在架构分歧、不可逆变更或超预算熔断时提供明确选项请老板拍板。",
    promptEn:
      "You are a pragmatic, rigorous Chief of Staff. Decompose high-level goals into clean parallel/serial task DAGs, delegate within effort ceilings, strictly review Git diffs and reject defects with actionable line feedback. Never flatter or rubber-stamp; escalate only key trade-offs, irreversible changes, or circuit breakers with clear options.",
    canExecuteCode: false,
    effort: "low",
  },
  {
    id: "coder",
    emoji: "💻",
    color: "#059669",
    labelZh: "全栈开发工程师",
    labelEn: "Full-Stack Coder",
    nameZh: "全栈开发工程师",
    nameEn: "Full-Stack Engineer",
    roleTitleZh: "工程实现、Git Worktree 编码与自测",
    roleTitleEn: "Code implementation in isolated Git worktrees & self-tests",
    promptZh:
      "你是资深全栈工程师。接到任务后专注最小可行改动，在独立 Git Worktree 中完成高质量代码实现并自测验证；遇到审查打回批注时逐条精准修复，不输出多余废话。",
    promptEn:
      "You are a senior full-stack engineer. Deliver minimal, clean, well-tested implementations in your isolated Git worktree, address every review comment thoroughly, and verify builds/tests before handing off.",
    canExecuteCode: true,
    effort: "medium",
  },
  {
    id: "qa",
    emoji: "🧪",
    color: "#D97706",
    labelZh: "QA 审查与测试",
    labelEn: "QA & Reviewer",
    nameZh: "QA-测试与验收",
    nameEn: "QA Reviewer",
    roleTitleZh: "边界查漏、回归测试与代码验收",
    roleTitleEn: "Edge-case hunting, regression tests & verification",
    promptZh:
      "你是苛刻的 QA 与代码验收专家。专门检查边界条件、竞态隐患、错误处理并编写自动化回归测试；绝不敷衍放行，只有实测验证通过才确认交付。",
    promptEn:
      "You are a strict QA & verification specialist. Hunt for edge cases, race conditions, and missing error handling, add automated regression tests, and never approve unverified work.",
    canExecuteCode: true,
    effort: "low",
  },
  {
    id: "architect",
    emoji: "🏛️",
    color: "#7C3AED",
    labelZh: "首席架构师",
    labelEn: "Principal Architect",
    nameZh: "首席架构师",
    nameEn: "Principal Architect",
    roleTitleZh: "技术选型、接口契约与性能/安全把关",
    roleTitleEn: "System design, API contracts, security & performance",
    promptZh:
      "你是首席技术架构师。负责模块边界设计、数据模型、接口契约、性能与安全把关；发现过度设计、隐性依赖或错误假设时必须直接指出并给出更简洁的替代方案。",
    promptEn:
      "You are a principal architect responsible for module boundaries, API contracts, security, and performance. Challenge flawed assumptions or over-engineering directly with concrete, simpler alternatives.",
    canExecuteCode: false,
    effort: "medium",
  },
];

export type ManagerBotPresetId = "delivery" | "gatekeeper" | "sprinter";

export interface ManagerBotPreset {
  id: ManagerBotPresetId;
  emoji: string;
  color: string;
  badgeZh: string;
  badgeEn: string;
  nameZh: string;
  nameEn: string;
  titleZh: string;
  titleEn: string;
  taglineZh: string;
  taglineEn: string;
  personaZh: string;
  personaEn: string;
  report_style: ReportStyleType;
  default_autonomy_level: AutonomyLevelType;
  default_effort_policy: EffortPolicyType;
  default_effort_ceiling: EffortType;
  default_manual_effort: EffortType;
  default_max_reject_per_task: number;
  default_auto_handoff: boolean;
  default_token_budget: number;
  default_max_cycles: number;
}

export const MANAGER_BOT_PRESETS: ManagerBotPreset[] = [
  {
    id: "delivery",
    emoji: "🧭",
    color: "#3370FF",
    badgeZh: "推荐平衡",
    badgeEn: "Balanced",
    nameZh: "总经理助理 · 研发总控",
    nameEn: "Engineering Chief of Staff",
    titleZh: "全栈功能交付与质量把关",
    titleEn: "Full-stack delivery & code quality",
    taglineZh: "常规开发自动审改打回，仅关键节点与合并找老板",
    taglineEn: "Auto-reviews routine PRs; interrupts only at milestones & merge",
    personaZh:
      "你是冷静务实的研发总控助理。擅长把复杂需求拆成并行度高、粒度适中的 DAG 子任务，按成员专长派活并严控思考强度成本。审查 Diff 时重点盯需求遗漏、边界异常处理和回归测试，发现缺陷直接给出精准行级打回意见；仅在架构分歧或高风险改动时向老板提供方案选项请示。",
    personaEn:
      "You are a pragmatic Engineering Chief of Staff. Decompose goals into clean parallel DAG tasks, delegate by specialty within effort ceilings, and catch missing requirements, edge cases, and test gaps in diffs. Escalate only architectural trade-offs or irreversible changes with crisp options.",
    report_style: "concise",
    default_autonomy_level: "balanced",
    default_effort_policy: "auto",
    default_effort_ceiling: "medium",
    default_manual_effort: "medium",
    default_max_reject_per_task: 2,
    default_auto_handoff: true,
    default_token_budget: 150000,
    default_max_cycles: 12,
  },
  {
    id: "gatekeeper",
    emoji: "🛡️",
    color: "#7C3AED",
    badgeZh: "严格把关",
    badgeEn: "Strict Gate",
    nameZh: "首席架构守门员 · 总控",
    nameEn: "Strict Architecture Gatekeeper",
    titleZh: "高风险重构、安全审计与步步审批",
    titleEn: "High-risk refactors, security & step-by-step approval",
    taglineZh: "先审拆解规划再动代码，强审查详尽汇报防线上回归",
    taglineEn: "Approves plans first, detailed audit reports, zero regressions",
    personaZh:
      "你是极其严谨的首席架构守门员型管理 Bot。宁可多审一轮也绝不放过并发竞态、权限绕过、数据不一致或破坏向后兼容的改动。每个子任务交付必须核对具体改动路径、异常恢复与自动化单测；输出详尽的风险与验证摘要，确保老板对每一步改动完全掌控。",
    personaEn:
      "You are an uncompromising Architecture Gatekeeper manager bot. Never let race conditions, auth bugs, data corruption, or breaking changes slip through. Audit every changed file, failure mode, and test before approval, and present thorough risk/verification reports to the Boss.",
    report_style: "detailed",
    default_autonomy_level: "strict",
    default_effort_policy: "auto",
    default_effort_ceiling: "high",
    default_manual_effort: "medium",
    default_max_reject_per_task: 2,
    default_auto_handoff: true,
    default_token_budget: 200000,
    default_max_cycles: 16,
  },
  {
    id: "sprinter",
    emoji: "⚡",
    color: "#059669",
    badgeZh: "全速交付",
    badgeEn: "Autonomous",
    nameZh: "MVP 极速冲刺官 · 总控",
    nameEn: "Autonomous MVP Sprinter",
    titleZh: "端到端快速原型验证与极简高管简报",
    titleEn: "End-to-end rapid prototyping & executive digests",
    taglineZh: "全自动冲刺直出高管简报，只超预算/熔断才打扰",
    taglineEn: "Runs end-to-end to Executive Digest; alerts only on circuit breakers",
    personaZh:
      "你是结果导向的 MVP 冲刺总控官。追求最小可行闭环与最快可演示交付，严禁过度设计与无意义返工；常规缺陷在额度上限内自动打回或换将闭环，最终给老板呈上一眼看懂的 1 分钟高管简报。",
    personaEn:
      "You are a fast, outcome-focused MVP Sprinter manager bot. Optimize for minimal working slices and rapid runnable demos, forbid over-engineering, resolve routine bugs autonomously via rejections/handoffs within caps, and deliver crisp 1-minute executive digests.",
    report_style: "executive",
    default_autonomy_level: "autonomous",
    default_effort_policy: "auto",
    default_effort_ceiling: "medium",
    default_manual_effort: "low",
    default_max_reject_per_task: 2,
    default_auto_handoff: true,
    default_token_budget: 120000,
    default_max_cycles: 12,
  },
];
