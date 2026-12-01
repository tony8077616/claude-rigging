---
description: Execute an implementation plan with Claude as the only filesystem writer. Prototype and audit run as Claude subagents (sonnet prototype, opus audit). Does not call agy.
---

# Execute - Claude 執行，子代理分工稽核（不呼叫 agy）

> **2026-12-01 起本指令不由 Claude Code 呼叫 agy（Antigravity）。** 依 [Antigravity FAQ](https://www.antigravity.google/docs/faq) 與 [Additional Terms §6](https://www.antigravity.google/terms)，未修改的 headless 與被當成子代理呼叫雖被允許，但把 harness 當成外部 agent loop 的裸模型（raw model proxy）有風險，因此採保守做法，不自動呼叫。原本由 agy 產生原型與稽核的步驟，改由 Claude 子代理執行；角色檔（`~/.claude/prompts/agy/`）仍作為子代理的指示。agy 只保留給使用者在自己的終端機手動使用（見文末「選用：手動 agy」）。

Multi-perspective execution: Get a prototype from the plan (sonnet subagent) → Claude refactors and implements → opus subagent audits the result.

> **Prerequisite:** Only execute after the user explicitly replies "Y" to the plan output. Role prompts in `~/.claude/prompts/agy/` (analyzer.md, architect.md, frontend.md, reviewer.md) are used as subagent instructions.

$ARGUMENTS

---

## Core Protocols

- **Language Protocol**: Use **English** when interacting with tools/models, communicate with user in their language
- **Code Sovereignty**: Prototype and analysis subagents use `subagent_type: "Plan"`, which has no Edit, Write or NotebookEdit tools. Bash remains available, so each prompt forbids file writes; this is a prompt-level constraint, not a tool-level guarantee. All modifications are made by Claude. Subagents output Unified Diff only.
- **Dirty Prototype Refactoring**: Treat a subagent's Unified Diff as "dirty prototype", must refactor to production-grade code
- **Stop-Loss Mechanism**: Do not proceed to next phase until current phase output is validated
- **Prerequisite**: Only execute after user explicitly replies "Y" to the plan output (if missing, must confirm first)
- **Self-contained prompts**: subagents do not see this conversation. Every prompt carries all needed context (plan, key files, constraints).
- **Headless or non-interactive runs**: when a step must ask or wait for the user and AskUserQuestion is unavailable, end the turn with `needs input: PAUSED_NEEDS_USER — <question>`, followed by the choices and a recommendation. Never poll, retry or guess, and never continue the affected step. Not being able to ask is never approval.

---

## Subagent Call Specification

**Per-phase model table**:

| Phase | Executor | Model |
|-------|----------|-------|
| Analysis / Planning | `Agent` with `subagent_type: "Plan"` (role: `analyzer.md` / `architect.md`) | `opus` |
| Implementation prototype | `Agent` with `subagent_type: "Plan"` (role: `frontend.md` / `architect.md`) | `sonnet` |
| Review / Audit | `Agent({subagent_type: "mm-reviewer", model: "opus"})` (role: `reviewer.md`), effort `medium` | `opus` |

**Call syntax** (prototype example; every `Agent` call sets `model`):

```
Agent({
  subagent_type: "Plan",
  model: "sonnet",
  description: "Prototype diff",
  prompt: "First Read ~/.claude/prompts/agy/frontend.md and follow it as your role. DO NOT modify any files. Output text only.\n\n<TASK>\nRequirement: <task description>\nContext: <plan content + target files + relevant code excerpts>\n</TASK>\nOUTPUT: Unified Diff Patch ONLY. Strictly prohibit any actual modifications."
})
```

**Failure rule**: the call FAILED if it returns no ```diff block (prototype) or no review findings (audit). Retry the same model once. If it still fails, ask the user (AskUserQuestion) before going further (headless: `PAUSED_NEEDS_USER`). Do not write a replacement diff in the same step; Claude may implement directly from the plan only after the user confirms.

**Audit Call** (Code Review / Audit) - prompt content:

```
First Read ~/.claude/prompts/agy/reviewer.md and follow it as your role. DO NOT modify any files. Output text only.

<TASK>
Scope: Audit the final code changes.
Inputs:
- The applied patch (git diff / final unified diff; in a non-git project, send the full file contents instead)
- The touched files (relevant excerpts if needed)
- The plan summary (restate the intent; the subagent has no prior context)
Constraints:
- Do NOT modify any files.
- Do NOT output tool commands that assume filesystem access.
</TASK>
OUTPUT:
1) A prioritized list of issues (severity, file, rationale)
2) Concrete fixes; if code changes are needed, include a Unified Diff Patch in a fenced code block.
```

**Role Prompts** (read by the subagent, not by this command):

| Phase | Role prompt |
|-------|-------------|
| Implementation (frontend) | `~/.claude/prompts/agy/frontend.md` |
| Implementation (backend) | `~/.claude/prompts/agy/architect.md` |
| Analysis | `~/.claude/prompts/agy/analyzer.md` |
| Review | `~/.claude/prompts/agy/reviewer.md` |

**IMPORTANT**:
- Use `run_in_background: true` for parallel subagent calls only; wait for their completion before using the results.
- If a subagent is stopped before it finishes, **MUST call `AskUserQuestion` to ask whether to rerun or split the work** (headless: `PAUSED_NEEDS_USER`).

---

## Execution Workflow

**Execute Task**: $ARGUMENTS

### Phase 0: Read Plan

`[Mode: Prepare]`

1. **Identify Input Type**:
   - Plan file path (e.g., `.claude/plan/xxx.md`)
   - Direct task description

2. **Read Plan Content**:
   - If plan file path provided, read and parse
   - Extract: task type, implementation steps, key files

3. **Pre-Execution Confirmation**:
   - If input is "direct task description" or plan is missing key files: confirm with user first
   - If cannot confirm user replied "Y" to plan: must confirm again before proceeding (headless: `PAUSED_NEEDS_USER`; an unanswered question is not "Y")

4. **Task Type Routing**:

   | Task Type | Detection | Route |
   |-----------|-----------|-------|
   | **Frontend** | Pages, components, UI, styles, layout | `frontend.md` subagent |
   | **Backend** | API, interfaces, database, logic, algorithms | `architect.md` subagent |
   | **Fullstack** | Contains both frontend and backend | `frontend.md` subagent ∥ `architect.md` subagent |

---

### Phase 1: Quick Context Retrieval

`[Mode: Retrieval]`

**Retrieval** (semble, per CLAUDE.md):

Based on the "Key Files" list in the plan, call `mcp__semble__search` with a query built from the key files, modules and function names, then `Read` the file at the returned line.

**Retrieval Strategy**:
- Extract target paths from plan's "Key Files" table
- Build semantic query covering: entry files, dependency modules, related type definitions
- If results insufficient, add 1-2 recursive retrievals

**Fallback tools**:
1. **Glob**: find target files from the plan's "Key Files" table
2. **semble**: search key symbols, function names and type definitions (`mcp__semble__search`); do not Grep for content
3. **Read**: read the discovered files to gather complete context
4. **Agent (Explore)**: for broader exploration, `Agent({subagent_type: "mm-scout", model: "haiku", ...})`

**After Retrieval**:
- Organize retrieved code snippets
- Confirm complete context for implementation
- Proceed to Phase 2

---

### Phase 2: Prototype Acquisition

`[Mode: Prototype]`

**Route Based on Task Type** (model: sonnet, per the table above):

#### Route A: Frontend/UI/Styles → frontend.md subagent

**Limit**: Context < 32k tokens; keep each prompt to the plan plus the minimum code excerpts.

1. Build the prompt from the plan, retrieved context and target files (all inline)
2. OUTPUT: `Unified Diff Patch ONLY. Strictly prohibit any actual modifications.`
3. **The frontend prototype is the visual baseline**
4. **WARNING**: Ignore its backend logic suggestions

#### Route B: Backend/Logic/Algorithms → architect.md subagent

1. Build the prompt from the plan, retrieved context and target files (all inline)
2. OUTPUT: `Unified Diff Patch ONLY. Strictly prohibit any actual modifications.`
3. **The backend prototype is the logic baseline; use its reasoning and debugging suggestions**

#### Route C: Fullstack → Parallel Subagents

1. Run the frontend and backend subagents in parallel, each with its own prompt
2. Wait for both to finish, then use both results
3. Each prompt restates the shared plan, since subagents share no context

**Follow the `Failure rule` and `IMPORTANT` instructions in `Subagent Call Specification` above.**

---

### Phase 3: Code Implementation

`[Mode: Implement]`

**Claude as Code Sovereign executes the following steps**:

1. **Read Diff**: Parse the Unified Diff Patch returned by the subagent

2. **Mental Sandbox**:
   - Simulate applying Diff to target files
   - Check logical consistency
   - Identify potential conflicts or side effects

3. **Refactor and Clean**:
   - Refactor "dirty prototype" to **highly readable, maintainable, enterprise-grade code**
   - Remove redundant code
   - Ensure compliance with project's existing code standards
   - **Do not generate comments/docs unless necessary**, code should be self-explanatory

4. **Minimal Scope**:
   - Changes limited to requirement scope only
   - **Mandatory review** for side effects
   - Make targeted corrections

5. **Apply Changes**:
   - Use Edit/Write tools to execute actual modifications
   - **Only modify necessary code**, never affect user's other existing functionality

6. **Self-Verification** (strongly recommended):
   - Run project's existing lint / typecheck / tests (prioritize minimal related scope)
   - If failed: fix regressions first, then proceed to Phase 4

---

### Phase 4: Audit and Delivery

`[Mode: Audit]`

#### 4.1 Automatic Audit

**After changes take effect, MUST immediately run the opus reviewer subagent** (Review model from the table) for Code Review:

1. **Audit subagent** (`subagent_type: "mm-reviewer"`, `model: "opus"`):
   - Role prompt: `~/.claude/prompts/agy/reviewer.md`
   - Input: Changed Diff + target files + plan summary (non-git project: no diff is available, send the full file contents)
   - Verify every finding you will FIX by running the tests and confirming it reproduces; reviewer output can be wrong
   - Focus: Security, performance, error handling, logic correctness; for frontend changes also accessibility, design consistency, user experience
   - For fullstack changes, run backend and frontend reviews in parallel as two subagents

Wait for the results before continuing. Subagents are stateless, so restate the context in each prompt.

#### 4.2 Integrate and Fix

1. Synthesize review feedback
2. Disposition every finding as FIX, DEFER, or REJECT. Reviewer verdicts are evidence, not authority. Before FIX, confirm the finding reproduces and check whether this change introduced it; a regression this change caused stays in scope even when the plan summary omits it.
   - Critical / High: fix within the approved scope, or stop and report.
   - Medium: a Medium this change introduced blocks: fix it or stop and report. A pre-existing Medium is fixed only inside the approved scope with a small change; otherwise DEFER with a reason.
   - Low: DEFER and report by default.
   - REJECT only with evidence.
3. Resolve conflicts between frontend and backend opinions by trust rules: Backend follows the architect.md output, Frontend follows the frontend.md output. Claude makes the final disposition.
4. Execute the FIX items
5. Recheck: after a fix, run one targeted recheck (the original reproduction plus a basic regression check). Repeat Phase 4.1 only when the code, the claim, or the environment has materially changed; a new review output alone does not count.
6. Cap: at most 5 review passes in total. If a blocker remains after the cap, stop and report to the user; do not start another pass.

#### 4.3 Delivery

After audit passes, report to user:

```markdown
## Execution Complete

### Change Summary
| File | Operation | Description |
|------|-----------|-------------|
| path/to/file.ts | Modified | Description |

### Audit Results
- Opus reviewer subagent: <Passed/Found N issues>
- Review passes used: <N of 5>
- Fixed: <list>
- Deferred (with reasons): <list>
- Rejected (with evidence): <list>
- Checks not run: <list>

### Recommendations
1. [ ] <Suggested test steps>
2. [ ] <Suggested verification steps>
```

---

## Key Rules

1. **Code Sovereignty** – All file modifications by Claude; prototype and analysis subagents are `Plan` type (no Edit/Write) and are prompted not to write files
2. **Dirty Prototype Refactoring** – subagent output treated as draft, must refactor
3. **Trust Rules** – Backend follows architect.md, Frontend follows frontend.md
4. **Minimal Changes** – Only modify necessary code, no side effects
5. **Mandatory Audit** – Must run the opus reviewer subagent after changes; the audit loop follows the cap and disposition rules in 4.2
6. **Self-contained prompts** – subagents get all context in every prompt

---

## Usage

```bash
# Execute plan file
/execute-agy .claude/plan/feature-name.md

# Execute task directly (for plans already discussed in context)
/execute-agy implement user authentication based on previous plan
```

---

## 選用：手動 agy（由使用者在自己的終端機執行，Claude 不執行）

若你想自己用 agy 做原型或稽核，在你自己的終端機、專案根目錄執行。Claude 不會讀取或套用其結果，本流程也不會自動接收。prompt 檔 = 角色檔（`frontend.md`、`architect.md` 或 `reviewer.md`）內容加上你的任務描述，不要貼程式碼片段，讓 agy 以自己的工具讀取 repo。要使用其結果，請自行判斷：

```
agy --mode plan --model gemini-4-argon-high -p "$(cat <你的 prompt 檔>)"
```

`--mode plan` 必須保留，否則 headless 預設 Auto 模式會寫檔。plan 模式下，寫檔請求可能變成 brain 目錄中的 artifact，不一定出現在 stdout，這是預期行為。若你的 agy 支援 `--add-dir`，請限定在專案目錄，不要包含 `~/.claude`（以 `agy --help` 確認）。執行前先確認工作樹沒有 `.env`、金鑰或憑證等秘密；agy 讀到的檔案內容會送到 Google。
