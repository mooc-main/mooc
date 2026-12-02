#!/usr/bin/env node
/**
 * 文档门禁：把 docs-check 的 error 结果与 docs-check.baseline.json 比对。
 * 只拦「新增」，放过「存量」；存量单调递减（棘轮）——修掉一条就得收紧基线，
 * 否则释放的额度会被复用，债务永不归零。
 *
 * 为什么不要求「必须全绿」：存量 49 条的根因是 agents/ 目录从未进过 git
 * (git ls-files agents/ = 0)，docs/** 里所有 agents/** 引用都无法核实。
 * 要求一次清零只会逼出 --no-verify，门禁等于没有。
 *
 * 用法：
 *   node scripts/docs-gate.mjs            判定（pre-commit 用这个）
 *   node scripts/docs-gate.mjs --staged   额外报告本次暂存文件上的存量债务
 *   node scripts/docs-gate.mjs --update   用当前结果重写基线（清理债务后必须跑）
 *   node scripts/docs-gate.mjs --explain  打印基线的债务分布
 * 退出码：0 通过 / 1 门禁失败 / 2 工具跑不起来
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = path.join(ROOT, 'scripts', 'docs-check.mjs');
const BASELINE_FILE = path.join(ROOT, 'scripts', 'docs-check.baseline.json');
const argv = process.argv.slice(2);
const UPDATE = argv.includes('--update');
const STAGED = argv.includes('--staged');
const EXPLAIN = argv.includes('--explain');
const MAX_SHOWN = 12;

// docs-check 的 --json 模式恒返回 0，判定权在本脚本手里。
let report;
try {
  const out = execFileSync('node', [CHECK, '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  report = JSON.parse(out);
} catch (e) {
  if (e && e.stdout === undefined) {
    console.error('docs-gate: 跑不动 scripts/docs-check.mjs --json');
    console.error(String((e && (e.stderr || e.message)) || e).slice(0, 1500));
  } else {
    console.error('docs-gate: docs-check --json 输出不是合法 JSON（检查其 --json 分支）');
  }
  process.exit(2);
}

const errors = report.issues.filter((i) => i.level === 'error');
// 同一 (file, msg) 折叠成计数：行号会随上方编辑漂移，不能当身份。
const key = (e) => e.file + ' :: ' + e.msg;
const fold = (list) => {
  const m = new Map();
  for (const e of list) {
    const k = key(e);
    if (!m.has(k)) m.set(k, { file: e.file, msg: e.msg, count: 0, lines: [] });
    const rec = m.get(k);
    rec.count += 1;
    if (rec.lines.length < MAX_SHOWN) rec.lines.push(e.line);
  }
  return m;
};
const current = fold(errors);
const total = errors.length;

function writeBaseline() {
  const entries = [...current.values()]
    .sort((a, b) => a.file.localeCompare(b.file) || a.msg.localeCompare(b.msg))
    .map((e) => ({ file: e.file, msg: e.msg, count: e.count }));
  const doc = {
    _comment: 'docs-check 存量 error 基线。只准减不准增：清空一条后跑 `pnpm docs:baseline` 收紧。',
    generatedBy: 'scripts/docs-gate.mjs --update',
    total,
    entries,
  };
  writeFileSync(BASELINE_FILE, JSON.stringify(doc, null, 2) + '\n');
  console.log('docs-gate: 基线已写入 scripts/docs-check.baseline.json（total=' + total + ', 条目 ' + entries.length + '）');
  process.exit(0);
}
if (UPDATE) writeBaseline();

if (!existsSync(BASELINE_FILE)) {
  console.error('docs-gate: 缺少基线文件 scripts/docs-check.baseline.json');
  console.error('  首次建立：node scripts/docs-gate.mjs --update');
  process.exit(2);
}

let base;
try {
  base = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
} catch (e) {
  console.error('docs-gate: 基线 JSON 解析失败：' + e.message);
  process.exit(2);
}
const allowed = new Map();
for (const e of base.entries || []) allowed.set(e.file + ' :: ' + e.msg, e.count);
const baseTotal = Number(base.total) || 0;

const over = [];
for (const [k, cur] of current) {
  const a = allowed.get(k) || 0;
  if (cur.count > a) over.push({ ...cur, allowed: a, added: cur.count - a });
}
over.sort((x, y) => y.added - x.added || x.file.localeCompare(y.file));

if (EXPLAIN) {
  const per = new Map();
  for (const e of base.entries || []) per.set(e.file, (per.get(e.file) || 0) + e.count);
  console.log('基线债务分布（total=' + baseTotal + '）：');
  for (const [f, n] of [...per].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) console.log('  ' + String(n).padStart(3) + '  ' + f);
  process.exit(0);
}

const lines = [];
for (const o of over) {
  lines.push('  ' + o.file + ':' + (o.lines[0] || 0) + '  +' + o.added + ' 新增（该签名基线=' + o.allowed + '，当前=' + o.count + '）');
  lines.push('      ' + o.msg);
}

if (over.length > 0) {
  console.error('docs-gate: 新增文档 error ' + over.reduce((s, o) => s + o.added, 0) + ' 条（基线允许 ' + baseTotal + ' 条存量）：');
  console.error(lines.slice(0, MAX_SHOWN * 2).join('\n'));
  if (over.length * 2 > MAX_SHOWN * 2) console.error('  ...（还有 ' + (over.length - MAX_SHOWN) + ' 组，跑 pnpm docs:check 看全量）');
  console.error('\n处置：修文档（路径写全到仓库根、或按 docs-check 规则声明「不存在/已删」），不要跑 --update 掩盖新增。');
  console.error('       --update 只用于「你确实清掉了存量」之后收紧基线。');
  process.exit(1);
}

let touchedNote = '';
if (STAGED) {
  let staged = [];
  try {
    staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean);
  } catch { /* 非 git 环境（如 tarball 检出）跳过 */ }
  const hit = new Set(staged);
  const debt = [...current.values()].filter((e) => hit.has(e.file));
  const n = debt.reduce((s, e) => s + e.count, 0);
  touchedNote = n > 0
    ? '；提示：本次暂存的 ' + debt.length + ' 个文件带 ' + n + ' 条存量债务（未阻塞；清完记得 pnpm docs:baseline）'
    : '；本次暂存文件不含存量债务';
}

if (total < baseTotal) {
  console.log('docs-gate: PASS 但基线过期——当前 error=' + total + ' < 基线 ' + baseTotal + '，请跑 `pnpm docs:baseline` 收紧（棘轮只准向下）。');
  process.exit(0);
}
console.log('docs-gate: PASS  error=' + total + ' 基线=' + baseTotal + '（零新增）' + touchedNote);
process.exit(0);
