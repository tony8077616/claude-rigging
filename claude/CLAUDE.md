<!-- SEMBLE_START -->
## Semble Code Search

A `semble` MCP server is available with two tools:
- `mcp__semble__search` — search the codebase with a natural-language or code query.
- `mcp__semble__find_related` — find code similar to a specific file and line.

Use `mcp__semble__search` to find where something is implemented — instead of using Grep or Glob to discover files. After semble returns the file and line, navigate there directly and read that file. Do not grep for the same content again.

Pass `content="docs"` to the MCP search tool for documentation and prose, `content="config"` for config files, or `content="all"` for everything. On the CLI, use `--content docs`, `--content config`, or `--content all` instead.

For CLI fallback or sub-agents without MCP access, use:

```bash
semble search "authentication flow" ./my-project --max-snippet-lines 10
semble search "deployment guide" ./my-project --content docs
semble search "database host port" ./my-project --content config
semble find-related src/auth.py 42 ./my-project
semble search "save model to disk" ./my-project --top-k 10
```

The index is built on first run and cached automatically. If `semble` is not on `$PATH`, use `uvx --from "semble[mcp]==0.6.2" semble`.

### Workflow

1. Call `mcp__semble__search` with a query describing what the code does or its name. The tool returns results with 10 lines of context each (function/class signature + first body lines, enough to confirm the location).
2. Navigate directly to the top result's file and line. Read only the function or class at that location.
3. Make the edit. Do not re-search or grep for the same content.
4. Set the MCP search tool's `content` field to `docs`, `config`, or `all` when searching beyond code.
5. Optionally use `mcp__semble__find_related` with `file_path`, `line`, and the same `content` selection to discover similar code elsewhere.
6. Use Grep with `output_mode: "count"` only when you need every occurrence of a literal string across the whole repo (e.g., all callers of a renamed function). Recursive shell searches (`rg`, `grep -r`, `findstr /s`, recursive `Select-String`) are blocked by hook.
<!-- SEMBLE_END -->

> 本機覆寫：上方 Semble 區段若被 `semble install` 重寫，以本段為準：Grep 只放行 `output_mode: "count"`；遞迴 shell 搜尋由 hook 攔截。

## 指令與程式寫法

- 停用所有程式語言的別名寫法，參數需要具名使用，不得省略。
- PowerShell 用完整 cmdlet 名稱（`Get-ChildItem`、`Get-Content`、`Set-Location`、`Write-Output`），不用 `ls`、`gci`、`cat`、`cd`、`echo`；參數寫成 `-Path`、`-LiteralPath`、`-Filter` 這類具名形式，不靠位置參數。
- 其他語言同理：不用 `import x as y` 這類別名，語言支援具名參數時就用具名（例如 Python 的關鍵字參數）。
- Bash 的 `ls`、`cat`、`grep` 是實際程式，不是別名，照常使用；`rm a` 這種沒有名稱的位置參數不受此限。
- 這是寫法規範，不加 hook，也不改 advisor-loop 的判定。
