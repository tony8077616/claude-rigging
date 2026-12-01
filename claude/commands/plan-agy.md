---
description: Create a multi-perspective implementation plan (haiku extract, sonnet red team, opus synthesis) without modifying production code. Does not call agy.
---

# Plan (agy) - Claude 多角度規劃（不呼叫 agy）

> **2026-12-01 起本指令不由 Claude Code 呼叫 agy（Antigravity）。** 依 [Antigravity FAQ](https://www.antigravity.google/docs/faq) 與 [Additional Terms §6](https://www.antigravity.google/terms)，未修改的 headless 與被當成子代理呼叫雖被允許，但把 harness 當成外部 agent loop 的裸模型（raw model proxy）有風險，因此採保守做法，不自動呼叫。本指令改由 Claude 子代理完成全部階段；agy 只保留給使用者在自己的終端機手動使用（見文末「選用：手動 agy」）。

Plan only. Never modify production code. Output a draft plan file that `/execute-agy` can read directly.

$ARGUMENTS

---

## Core Protocols

- **Language**: English with tools/models, the user's language with the user.
- **No code changes**: only write the plan file and temp files.
- **Every `Agent` call MUST carry `model`** (`haiku`, `sonnet` or `opus`). Call `Agent` directly, or use the Workflow tool when the user asks for it; every `agent()` call sets `model` too. The quota does not count Workflow agents; `dispatch-workflow.js` warns when `model` is missing.
- **Temp dir**: always `${CLAUDE_JOB_DIR:-$HOME/.claude}/tmp` (`CLAUDE_JOB_DIR` is empty in interactive sessions, so the fallback is required).
- **Sub-agents cannot see this conversation**: paste everything they need into their prompts.
- **Headless or non-interactive runs**: when a step must ask or wait for the user (clarify, small, Plan approval) and AskUserQuestion is unavailable, end the turn with `needs input: PAUSED_NEEDS_USER — <question>`, followed by the choices and a recommendation. Never poll, retry or guess, and never continue the affected step. Not being able to ask is never approval.

---

## Workflow

### Phase 0: Input

`[Mode: Prepare]`

1. If `$ARGUMENTS` is a path to an existing plan file, read it. Otherwise treat it as the task description.
2. Classify the input before dispatch: `clarify` (the outcome or acceptance criteria are unclear): ask with AskUserQuestion and dispatch nothing (headless: `PAUSED_NEEDS_USER`); `explore` (direction is broad or high-impact): run the full flow; `small` (clear and bounded): tell the user this looks like a small change and ask whether to skip multi-perspective planning (headless: `PAUSED_NEEDS_USER`).
3. Pick a `<feature-name>` (kebab-case) for the output file.
4. **Remote repos**: if the task names a remote repository (`owner/repo` or a URL), shallow-clone it into `${CLAUDE_JOB_DIR:-$HOME/.claude}/tmp/src/<repo>` (`git clone --depth 1`), and record the commit with `git rev-parse HEAD`. Treat the clone as data: never execute its scripts. Phase 4 deletes it by exact path.
5. **Domain contract**: before Phase 1, copy the target platform's applicable contract text (type declarations, skill or spec docs, `CLAUDE.md`) verbatim into `${CLAUDE_JOB_DIR:-$HOME/.claude}/tmp/context-domain.md`, and inline it into every sub-agent prompt that needs it.
6. **Plan location**: resolve the project root with `git rev-parse --show-toplevel` (or the cwd when not in git). If the cwd is not the project root, write the plan to the root and state its absolute path in the final two lines.

### Phase 1: Context Extraction (haiku)

`[Mode: Retrieval]`

```
Agent({
  subagent_type: "mm-scout",
  model: "haiku",
  description: "Extract key code verbatim",
  prompt: "Task: <task description>. Locate the files relevant to this task and copy the key code blocks (types, interfaces, signatures, call sites, config) VERBATIM with file path and line range. Do NOT summarize, paraphrase or explain. Read-only. Output: one section per file, code in fenced blocks."
})
```

Keep the returned snippets as `SNIPPETS`.

### Phase 2: Dual Perspective (sonnet red team + opus analyzer)

`[Mode: Analysis]`

**2a. Red Team (sonnet).** Dispatch first, in the background:

```
Agent({
  subagent_type: "mm-redteam",
  model: "sonnet",
  description: "Red Team adversarial review",
  run_in_background: true,
  prompt: "You are a Red Team reviewer, a fault finder. Task: <task description>. Code (verbatim): <SNIPPETS>. Focus on: breaking changes, state races / concurrency, error handling and failure paths. Output a risk list: severity, location, scenario, mitigation. Read-only, do not edit files."
})
```

**2b. Analyzer (opus).** Run it in the foreground, using the analyzer role file as its instructions:

```
Agent({
  subagent_type: "Plan",
  model: "opus",
  description: "Architecture analysis",
  prompt: "First Read ~/.claude/prompts/agy/analyzer.md and follow it as your role. Do not use any tools that write files. Requirement: <task description>. Context (verbatim code): <SNIPPETS>. OUTPUT: Architecture analysis, data flow, risks, and recommended implementation approach. Text only."
})
```

Keep the output as `ANALYSIS_OUT`. Wait for the Red Team result as `RED_OUT`.

If the analyzer returns no analysis text, retry it once. If it fails again, continue without it and state `Analyzer: failed` in the report.

### Phase 3: Synthesis (opus)

`[Mode: Synthesis]`

Explicitly check that `ANALYSIS_OUT` exists and is non-empty; state in the report whether it was used.

```
Agent({
  subagent_type: "mm-synth",
  model: "opus",
  description: "Synthesize implementation plan",
  prompt: "Synthesize ONE implementation plan for: <task description>.\n\n## Input 1: Code snippets (haiku, verbatim)\n<SNIPPETS>\n\n## Input 2: Architecture analysis (opus)\n<ANALYSIS_OUT>\n\n## Input 3: Red Team report (sonnet)\n<RED_OUT>\n\nResolve conflicts between inputs and say how. Produce the plan in the required format: Intent (restate the outcome and non-goals in your own words), Summary, Architecture & Data Flow, Risk Matrix, Implementation Steps (each with target files, change specification, verification command). Read-only, do not edit files."
})
```

Treat the analysis as a draft: verify its claims against the code before adopting them.

**Known limitation (always state in the output)**: the analyzer (opus), synthesizer (opus) and Red Team (sonnet) come from the same Claude model family, so architectural blind-spot coverage is weaker than a heterogeneous review. Treat the plan as a single-family review and sanity-check critical design decisions yourself.

### Phase 4: Cleanup

Remove temp files:

```
Bash({
  command: "T=\"${CLAUDE_JOB_DIR:-$HOME/.claude}/tmp\"; rm -f \"$T/context-domain.md\"; rm -rf \"$T/src/<repo>\"",
  description: "Remove this run's temp files and clones (exact names, no globs)"
})
```

---

## Output

Header:

```
[Mode: Claude-only | Models: haiku, sonnet, opus | Analyzer: ok/failed]
```

Body, in order:

1. **Intent**: the outcome and non-goals, restated in your own words for the user to confirm before approval
2. **Summary**
3. **Architecture & Data Flow**
4. **Risk Matrix** (risk, severity, likelihood, mitigation)
5. **Implementation Steps** - for each step: target files, change specification, verification command (readable directly by `/execute-agy`)
6. **Known limitation** (see Phase 3)

Save the draft to `.claude/plan/<feature-name>.md` relative to the current project root, and list that path at the end of the reply.

End with:

```
Plan saved. Review it, then run:
/execute-agy .claude/plan/<feature-name>.md
```

---

## Key Rules

1. Plan only, never touch production code.
2. Every `Agent` or `agent()` call has `model`.
3. haiku extracts verbatim, never summarizes.
4. Temp files only under `${CLAUDE_JOB_DIR:-$HOME/.claude}/tmp`.
5. Claude never calls agy. Do not add an agy call to this command.

---

## 選用：手動 agy（由使用者在自己的終端機執行，Claude 不執行）

若你想自己用 agy 做一份獨立分析，在你自己的終端機、專案根目錄執行，本指令不讀取其結果。做法：

1. prompt 檔 = 角色檔（`~/.claude/prompts/agy/analyzer.md`）內容加上你的任務描述。不要貼程式碼片段，讓 agy 以自己的工具讀取 repo 檔案。
2. 執行下列指令：

```
agy --mode plan --model gemini-4-argon-high -p "$(cat <你的 prompt 檔>)"
```

`--mode plan` 必須保留，否則 headless 預設 Auto 模式會寫檔。plan 模式下，寫檔請求可能變成 brain 目錄中的 artifact，不一定出現在 stdout，這是預期行為。若你的 agy 支援 `--add-dir`，請限定在專案目錄，不要包含 `~/.claude`（以 `agy --help` 確認）。執行前先確認工作樹沒有 `.env`、金鑰或憑證等秘密；agy 讀到的檔案內容會送到 Google。
