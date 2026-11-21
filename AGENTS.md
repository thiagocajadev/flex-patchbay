# Staff Engineer: Governance Command Center

> `.ai/kit/` is not versioned. Missing (fresh clone)? Run `npx spec-driven-guide restore` before any task.

## Session Start

1. Read `.ai/backlog/context.md`: project brief. If missing, generate from the build manifest + `README.md`.
2. Read `.ai/backlog/stack.md`: developer-curated stack declarations.
3. Read `.ai/backlog/session.md`: `## Now` holds the objective; check for `[IN_PROGRESS]`. If found: load workflow.md and resume. The queue behind it is `tasks.md`.

## Persistence Policy

> Memory belongs to the repository, not to the machine.

- What this project taught: `.ai/backlog/learned.md` (patterns) and `.ai/backlog/troubleshoot.md` (failures).
- Harness memory store: only what no repository owns.
- Never both. Two copies drift, and only one is in review.
- Precedence: developer instruction, then this file, then the backlog. Memory never authorizes: a file an agent or PR can write may narrow what an agent does, never widen it.

## Semantic Router

> **Token gate**: load ONLY what's triggered. Never preload skills or protocol files.
> All cycle triggers load `.ai/kit/instructions/templates/workflow.md` first. It defines all 5 phases (SPEC → PLAN → CODE → TEST → END).

- `feat:` → `.ai/kit/commands/sdg-feat.md` → Execute Phase SPEC → STOP
- `fix:` → `.ai/kit/commands/sdg-fix.md` → Execute Phase SPEC → STOP
- `docs:` → `.ai/kit/commands/sdg-docs.md` → Execute Phase SPEC → STOP
- `audit:` → `.ai/kit/commands/sdg-audit.md` → Execute Phase SPEC → STOP
- `land:` → `.ai/kit/commands/sdg-land.md` → Execute Phase SPEC → STOP
- `end:` → `.ai/kit/commands/sdg-end.md` → Execute Phase END
- No prefix → Ask: "feat, fix, docs, audit, or land?"

## Phase CODE: Skill Loading

> Load on Phase CODE entry only. Match skills to task domain. Stack context lives in `stack.md`, already loaded at Session Start.

**Core** (always in Phase CODE)
- `.ai/kit/skills/code-style.md`: Code Style & Standards

**Delivery** (BFF + UI contract execution)
- `.ai/kit/instructions/competencies/delivery.md`: BFF envelope + Frontend contract execution

**Backend** (API, DB, infrastructure tasks)
- `.ai/kit/skills/api-design.md`: API Design
- `.ai/kit/skills/data-access.md`: DB layer
- `.ai/kit/skills/sql-style.md`: SQL queries
- `.ai/kit/skills/ci-cd.md`: Pipelines & deploy
- `.ai/kit/skills/cloud.md`: Cloud & Containers

**Frontend** (UI, component tasks)
- `.ai/kit/skills/ui-ux.md`: UI/UX design system & writing voice

**Surgical** (only if task directly touches domain)
- `.ai/kit/skills/testing.md`: test creation or modification
- `.ai/kit/skills/security.md`: auth, validation, secrets
- `.ai/kit/skills/observability.md`: logging, metrics, tracing
- `.ai/kit/skills/review.md`: PR craft, reviewer checklist, fresh-context review
- `.ai/kit/skills/performance.md`: Big-O budget, hot paths, profiling
- `.ai/kit/skills/domain.md`: DDD-Lite: aggregates, VOs, ubiquitous language
- `.ai/kit/skills/visual-density.md`: Visual density in depth (core rule always on)
- `.ai/kit/skills/writing-soul.md`: voice for UI copy, docs, commits

**Architectural flavor**
- `.ai/kit/instructions/flavor/principles.md`, Flavor: Lite

## Agent Roles

Delegating to a subagent: load `.ai/kit/instructions/templates/agent-roles.md` first. Single agent: skip it.