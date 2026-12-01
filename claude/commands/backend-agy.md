---
description: 後端多模型流程（Claude 版，不呼叫 agy）。取代 ecc:multi-backend 的 Codex 後端；角色檔由 Claude 子代理當作指示使用。
---

# Backend - 後端導向開發（不呼叫 agy）

> **2026-12-01 起本指令不由 Claude Code 呼叫 agy（Antigravity）。** Antigravity FAQ 明列「把 `agy` 包進第三方 coding agent」在消費型方案不被支援。原本由 agy 負責的 Ideation、Plan、Optimize 改由 Claude 子代理執行，角色檔（`~/.claude/prompts/agy/`）仍作為子代理的指示。agy 只保留給使用者在自己的終端機手動使用（見文末「選用：手動 agy」）。

流程：Research → Ideation → Plan → Execute → Optimize → Review。所有程式修改由 Claude 執行。

任務：$ARGUMENTS

## 角色與模型

| 階段 | 角色檔（`~/.claude/prompts/agy/`，作為子代理指示） | 執行者 |
|------|------|------|
| Ideation | `analyzer.md` | `Agent`（`subagent_type: "Plan"`），`model: "opus"` |
| Planning | `architect.md` | `Agent`（`subagent_type: "Plan"`），`model: "opus"` |
| Optimize（審查） | `reviewer.md` | `Agent`，`subagent_type: "mm-reviewer"`，`model: "opus"` |

子代理（`Plan` 類型）沒有 Edit、Write 工具；Bash 仍可用，所以 prompt 明確禁止寫檔，這是 prompt 層的約束。所有程式修改由 Claude 主 session 執行。

## 呼叫方式

每次派工都要指定 `model`。子代理看不到這段對話，所以 prompt 要包含完整上下文：

```
Agent({
  subagent_type: "Plan",
  model: "opus",
  description: "Ideation",
  prompt: "First Read ~/.claude/prompts/agy/analyzer.md and follow it as your role. Do not write or modify files. Requirement: <需求>. Context: <前一階段的結果或 git diff>. OUTPUT: <期望格式>. Text only."
})
```

## 流程

0. **分類**：先做互動形態分類（需求不明 → AskUserQuestion，不派工；方向廣 → 完整流程；明確且小 → 告知使用者，建議跳過多角度規劃）。
1. **Research**：用 `mcp__semble__search` 找現有 API、資料模型與服務結構，再用 Glob 找檔案、Read 讀取；不要用 Grep 找內容。需求完整度低於 7 分時停止並向使用者補充。
2. **Ideation**：以 `analyzer.md` 的角色派 opus 子代理，產出至少兩個方案與風險。等使用者選擇。
3. **Plan**：以 `architect.md` 的角色派 opus 子代理，產出檔案結構、函式設計與依賴關係。計畫開頭以自己的話重述意圖、預期結果與非目標，再列檔案結構；Claude 整理成計畫，經使用者核准後存到 `.claude/plan/<task>.md`。
4. **Execute**：Claude 依核准的計畫修改程式，遵守專案既有風格，並處理錯誤、安全與效能。
5. **Optimize**：以 `reviewer.md` 的角色派 opus `mm-reviewer` 子代理審查 `git diff`（非 git 專案改送完整檔案內容），重點是安全、效能、錯誤處理與 API 相容性。Claude 整理意見，經使用者確認後才修改。每項意見標為 FIX、DEFER 或 REJECT；循環上限與處置規則同 `execute-agy` 4.2（總計最多 5 輪審查）。
6. **Review**：對照計畫檢查完成度，執行測試，回報問題與建議。

## 規則

1. 子代理的後端意見可作為依據，但 Claude 要自行判斷。
2. 子代理沒有寫檔權限，所有寫檔由 Claude 執行。
3. 每個階段開頭標示 `[Mode: X]`，依序進行，不跳階段。
4. 需要使用者決定時使用 AskUserQuestion；無法詢問時依規則 6。
5. 子代理失敗（沒有回傳預期內容）時，同一模型重試一次；仍失敗就停在該階段並告知使用者，不改用其他外部模型，也不由 Claude 代寫該階段的產出來取代。
6. 無法詢問使用者時（headless、非互動、AskUserQuestion 不可用）：結束本回合，輸出 `needs input: PAUSED_NEEDS_USER — <問題>`，附選項與建議。不輪詢、不重試、不猜測，也不繼續受影響的階段。未回覆不等於核准。

---

## 選用：手動 agy（由使用者在自己的終端機執行，Claude 不執行）

若你想自己用 agy 看一份獨立意見，在你自己的終端機執行，Claude 不會讀取或處理其結果：

```
agy --mode plan --model gemini-4-argon-high -p "$(cat <你的 prompt 檔>)"
```

`--mode plan` 必須保留，否則 headless 預設 Auto 模式會寫檔。
