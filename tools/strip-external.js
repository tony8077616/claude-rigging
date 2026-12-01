// 移除 repo 匯出時不應依賴的外部 app 設定（calico 修補版、Orca）。
// 用法：node strip-external.js <settings.json> <keybindings.json>
// 只在能位元組相同地來回序列化時才改寫；移除數量與殘留檢查不符就 throw。
'use strict';
const fs = require('fs');

// context-mode-cache-heal：context-mode 外掛（1.0.169）自動部署的舊版遺留，目前安裝的 2.2.4 不部署它
const HOOK_MARKERS = ['calico/update.ps1', '/.orca/agent-hooks/', 'context-mode-cache-heal'];
const KEYBIND_PREFIXES = ['command:orca-'];

function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(2);
}

function isMarkedHook(h) {
  return h && typeof h.command === 'string' && HOOK_MARKERS.some(m => h.command.includes(m));
}

function serialize(obj) {
  return JSON.stringify(obj, null, 2) + '\n';
}

function readStrict(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const obj = JSON.parse(raw);
  if (serialize(obj) !== raw) fail(`${file}: 格式無法位元組相同地重現，拒絕改寫`);
  return { raw, obj };
}

function stripSettings(obj) {
  let removed = 0;
  const events = obj.hooks || {};
  for (const ev of Object.keys(events)) {
    const groups = events[ev];
    const kept = [];
    for (const g of groups) {
      const hooks = Array.isArray(g.hooks) ? g.hooks : [];
      const marked = hooks.filter(isMarkedHook);
      if (marked.length === 0) { kept.push(g); continue; }
      if (marked.length !== hooks.length) fail(`${ev}: hook 與其他 hook 共用同一個 group，無法安全移除`);
      removed += marked.length;
    }
    if (kept.length === 0) delete events[ev];
    else events[ev] = kept;
  }
  if (Object.keys(events).length === 0) delete obj.hooks;
  if (obj.statusLine && typeof obj.statusLine.command === 'string' &&
      HOOK_MARKERS.some(m => obj.statusLine.command.includes(m))) {
    delete obj.statusLine;
    removed += 1;
  }
  return removed;
}

function stripKeybindings(obj) {
  let removed = 0;
  const contexts = Array.isArray(obj.bindings) ? obj.bindings : [];
  for (const ctx of contexts) {
    const b = ctx.bindings || {};
    for (const k of Object.keys(b)) {
      if (typeof b[k] === 'string' && KEYBIND_PREFIXES.some(p => b[k].startsWith(p))) {
        delete b[k];
        removed += 1;
      }
    }
  }
  obj.bindings = contexts.filter(ctx => ctx.bindings && Object.keys(ctx.bindings).length > 0);
  return removed;
}

function residual(text) {
  return HOOK_MARKERS.some(m => text.includes(m)) || KEYBIND_PREFIXES.some(p => text.includes(p));
}

function main() {
  const [settingsPath, keybindPath] = process.argv.slice(2);
  if (!settingsPath || !keybindPath) fail('用法：node strip-external.js <settings.json> <keybindings.json>');

  // 兩個檔案都先算好並驗證，全部通過才寫入，避免只寫了一半
  const s = readStrict(settingsPath);
  const sRemoved = stripSettings(s.obj);
  const sOut = serialize(s.obj);
  if (residual(sOut)) fail('settings 移除後仍殘留外部 app 的標記，中止');

  const k = readStrict(keybindPath);
  const kRemoved = stripKeybindings(k.obj);
  const kOut = serialize(k.obj);
  if (residual(kOut)) fail('keybindings 移除後仍殘留外部 app 的標記，中止');

  if (sOut !== s.raw) fs.writeFileSync(settingsPath, sOut, 'utf8');
  if (kOut !== k.raw) fs.writeFileSync(keybindPath, kOut, 'utf8');

  process.stdout.write(`removed hooks/statusLine=${sRemoved} keybindings=${kRemoved}\n`);
}

main();
