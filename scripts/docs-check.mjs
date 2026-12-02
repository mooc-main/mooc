#!/usr/bin/env node
/**
 * scripts/docs-check.mjs — MOOC monorepo 文档一致性检查
 *
 * 零依赖、Node >= 20、只读为主（--fix 仅重写生成区）。
 * 设计原则：只校验「程序能确定性判定」的内容；语义正确性交给 Agent + 代码。
 *
 * 规则
 *   R1  Markdown 本地链接目标必须存在
 *   R2  反引号里的路径 token 必须存在（带扩展名或以 / 结尾的才校验）
 *   R3  命中 gitignore 的缺失路径降级为 info（私有/本地产物不算错误）
 *   R4  docs/INDEX.md 与 docs/** 双向一致
 *   R5  workspace 包清单 <-> docs/architecture/monorepo.md 生成区一致
 *   R6  docs/notes/*.md frontmatter 完整、status 合法、同 area 唯一 implemented、
 *       supersedes/superseded_by 可解析、links 路径存在
 *   R7  GENERATED 区被手工改动 -> error；CHECKED 区内容与实际文件不一致 -> error
 *   R8  根 AGENTS.md 体积（Codex project_doc_max_bytes 会静默截断）
 *   R9  最后核对日期 > 90 天 -> info
 *   R10 空壳文档 -> warn
 *
 * 用法：node scripts/docs-check.mjs [--fix]
 * 退出码：有 error -> 1，否则 0
 */
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = process.argv.includes('--fix');
// --json：把结构化结果交给 scripts/docs-gate.mjs 判定（基线棘轮 + 预算），人类可读输出与退出码由调用方决定
const JSON_MODE = process.argv.includes('--json');
const TODAY = new Date('2026-12-02T00:00:00+08:00');

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.turbo', '.swc', 'coverage',
  'logs', 'tmp', '.pnpm-store', '.scratch', '.agent', '.output', 'be-agents', 'openspec',
]);
const DOC_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.py',
  '.css', '.scss', '.less', '.yaml', '.yml', '.toml', '.html',
]);
const SKIP_PATH_SUBSTR = ['/dist/', '/node_modules/', '/.next/', '/tmp/hls/', '/logs/', '/.pnpm-store/'];
const AGENT_SIZE_WARN = 10 * 1024;
const AGENT_SIZE_ERROR = 28 * 1024;

const issues = [];
const notes = [];
const rel = (f) => (path.relative(ROOT, f) || '.').split(path.sep).join('/');
const add = (level, file, line, msg) => issues.push({ level, file: rel(file), line, msg });

const fileCache = new Map();
function read(f) {
  if (fileCache.has(f)) return fileCache.get(f);
  let s = null;
  try { s = readFileSync(f, 'utf8'); } catch { s = null; }
  fileCache.set(f, s);
  return s;
}

function walk(dir, out = []) {
  let ents;
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!IGNORE_DIRS.has(e.name)) walk(full, out); }
    else if (e.isFile()) out.push(full);
  }
  return out;
}

/* ---------------- frontmatter ---------------- */
function splitFrontmatter(text) {
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) return { fm: null, body: text, offset: 0 };
  const lines = text.split(/\r?\n/);
  let end = -1;
  for (let i = 1; i < lines.length; i++) { if (lines[i].trim() === '---') { end = i; break; } }
  if (end === -1) return { fm: null, body: text, offset: 0 };
  return { fm: parseFm(lines.slice(1, end)), body: lines.slice(end + 1).join('\n'), offset: end + 1 };
}
function unquote(v) {
  v = v.trim();
  if (v === 'null' || v === '~') return null;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
  return v;
}
function asList(v) {
  v = v.trim();
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map((x) => unquote(x));
  }
  return [unquote(v)];
}
function parseFm(lines) {
  const out = { links: {} };
  let linkKey = null;
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const ind = line.length - line.trimStart().length;
    const t = line.trim();
    const m = /^([\w-]+):\s*(.*)$/.exec(t);
    if (ind === 0) {
      linkKey = null;
      if (!m) continue;
      const [, k, v] = m;
      if (k === 'links') continue;
      out[k] = v.trim() === '' ? '' : (/^\[.*\]$/.test(v.trim()) ? asList(v) : unquote(v));
    } else if (ind <= 3 && m) {
      linkKey = m[1];
      const v = m[2].trim();
      out.links[m[1]] = v === '' ? [] : (/^\[.*\]$/.test(v) ? asList(v) : [unquote(v)]);
    } else if (ind >= 4 && t.startsWith('-') && linkKey) {
      if (!Array.isArray(out.links[linkKey])) out.links[linkKey] = [];
      out.links[linkKey].push(unquote(t.slice(1).trim()));
    }
  }
  return out;
}
function visibleLines(text) {
  const out = [];
  let inFence = false;
  let fenceChar = null;
  text.split(/\r?\n/).forEach((s, i) => {
    const m = /^\s*(`{3,}|~{3,})/.exec(s);
    if (m) {
      if (!inFence) { inFence = true; fenceChar = m[1][0]; }
      else if (m[1][0] === fenceChar) { inFence = false; fenceChar = null; }
      return;
    }
    if (!inFence) out.push({ n: i + 1, s });
  });
  return out;
}

/* ---------------- 目标区（生成/校验） ---------------- */
function regionRange(text, kind, name) {
  const begin = `<!-- BEGIN ${kind}: ${name} -->`;
  const end = `<!-- END ${kind}: ${name} -->`;
  const b = text.indexOf(begin);
  const e = text.indexOf(end);
  if (b === -1 || e === -1 || e < b) return null;
  const start = b + begin.length + 1;
  return { start, end: e, current: text.slice(start, e) };
}
function replaceRegion(text, range, content) {
  return text.slice(0, range.start) + content + text.slice(range.end);
}

/* ---------------- workspace 真相 ---------------- */
function readWorkspace() {
  const f = path.join(ROOT, 'pnpm-workspace.yaml');
  const s = read(f);
  if (s === null) { add('error', f, 0, 'pnpm-workspace.yaml 不存在，无法校验包清单'); return { globs: [] }; }
  const globs = [];
  let inPackages = false;
  for (const line of s.split(/\r?\n/)) {
    if (/^\s*packages:\s*$/.test(line)) { inPackages = true; continue; }
    if (inPackages) {
      const m = /^\s*-\s*(.+?)\s*$/.exec(line);
      if (m) globs.push(unquote(m[1]));
      else if (line.trim() && !/^\s*#/.test(line) && !/^\s/.test(line)) inPackages = false;
    }
  }
  return { globs, file: f };
}
function globToRegex(g) {
  const esc = g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*\*/g, '::DOUBLE::').replace(/\*/g, '[^/]+')
    .replace(/::DOUBLE::/g, '.*');
  return new RegExp('^' + esc + '$');
}
function workspacePackages() {
  const { globs } = readWorkspace();
  const regexes = globs.map((g) => ({ g, re: globToRegex(g) }));
  const dirs = walk(ROOT, [])
    .filter((f) => path.basename(f) === 'package.json')
    .map((f) => path.dirname(f))
    .filter((d) => {
      const r = rel(d);
      if (r === '.') return false;
      return regexes.some(({ re }) => re.test(r));
    })
    .filter((d) => !SKIP_PATH_SUBSTR.some((s) => ('/' + rel(d) + '/').includes(s)));
  const pkgs = [];
  for (const d of dirs) {
    let json;
    try { json = JSON.parse(read(path.join(d, 'package.json'))); } catch (e) {
      add('error', path.join(d, 'package.json'), 0, 'package.json 解析失败：' + e.message); continue;
    }
    if (!json.name) { add('error', path.join(d, 'package.json'), 0, '缺少 name 字段'); continue; }
    pkgs.push({
      dir: rel(d), name: json.name, version: json.version ?? '-',
      private: json.private === true,
      deps: Object.keys({ ...(json.dependencies || {}), ...(json.devDependencies || {}) }),
    });
  }
  pkgs.sort((a, b) => a.dir.localeCompare(b.dir));
  return { pkgs, globs };
}

/* ---------------- git ignore ---------------- */
function ignoredSet(candidates) {
  if (candidates.size === 0) return new Set();
  const r = spawnSync('git', ['check-ignore', '--stdin'], {
    cwd: ROOT, input: [...candidates].join('\n'), encoding: 'utf8',
  });
  if (r.error) { notes.push('note: git check-ignore 不可用（' + r.error.message + '），R3 降级跳过'); return new Set(); }
  return new Set((r.stdout || '').split('\n').filter(Boolean).map((p) => p.split(path.sep).join('/')));
}

/* ---------------- 收集待校验路径 ---------------- */
const LINK_RE = /\[[^\]]*\]\(\s*([^)\s]+?)\s*(?:"[^"]*")?\)/g;
const TOKEN_RE = /`([^`\n]+)`/g;
const BAD_TOKEN_CHARS = /[<>*$(){}\[\]|,'"]/;

function isPathToken(raw) {
  let t = raw.trim();
  if (!t) return null;
  t = t.replace(/:\d+(:\d+)?$/, '');          // server/src/app.ts:42
  if (t.startsWith('/')) return null;            // /api/xxx、/ws/live 是路由不是路径
  if (t.startsWith('@') || t.startsWith('~')) return null; // 包说明符 @mooc/x，不是文件路径
  if (t.includes('..')) return null;             // 跨目录跳转由 R1 链接负责
  if (!t.replace(/^\.\//, '').replace(/\/+$/, '').includes('/')) return null; // src/、./app.ts 这类裸名歧义太高
  if (t.startsWith('git@') || t.startsWith('http')) return null;
  if (t.startsWith('http://') || t.startsWith('https://') || t.startsWith('mailto:')) return null;
  if (BAD_TOKEN_CHARS.test(t)) return null;    // 含通配符/占位符/正则/动态段 -> 交给人工
  if (/\s/.test(t)) return null;
  const isDir = t.endsWith('/');
  const ext = path.extname(t);
  if (!isDir && !DOC_EXTS.has(ext)) return null; // 只校验明确像文件的
  return t;
}
function resolveTarget(fromFile, target) {
  const clean = decodeURIComponent(target.split('#')[0].split('?')[0]).trim();
  if (!clean) return null;
  if (/^[a-z]+:\/\//i.test(clean) || clean.startsWith('mailto:')) return null;
  return path.resolve(path.dirname(fromFile), clean);
}

// 正文声明「该路径不存在/已删除」时降级为 info；也可用显式标记 docs-check:ignore
const ABSENT_RE = /不存在|不覆盖|已删|已移除|迁移自|幽灵|未跟踪|丢失|勿引|旧路径|历史上的/;
const IGNORE_MARK = /docs-check:ignore/;
const missingCandidates = new Map(); // relPath -> [{file,line,label,absent}]
// kind: 'link' -> 只有显式 docs-check:ignore 才豁免；'token' -> 正文声明「不存在/已删」也可豁免
function recordMissing(relPath, file, line, label, srcLine, kind) {
  if (!missingCandidates.has(relPath)) missingCandidates.set(relPath, []);
  const marked = IGNORE_MARK.test(srcLine || '');
  const absent = marked || (kind === 'token' && ABSENT_RE.test(srcLine || ''));
  missingCandidates.get(relPath).push({ file, line, label, absent });
}

const allFiles = walk(ROOT, []);
const agentsFiles = allFiles.filter((f) => path.basename(f) === 'AGENTS.md').sort();
const docsFiles = existsSync(path.join(ROOT, 'docs')) ? walk(path.join(ROOT, 'docs'), []).filter((f) => f.endsWith('.md')).sort() : [];
const claudeFiles = allFiles.filter((f) => path.basename(f) === 'CLAUDE.md' && rel(f) === 'CLAUDE.md');
const scanned = [...new Set([...agentsFiles, ...claudeFiles, ...docsFiles])].sort();

/* R1 + R2：链接与路径 token */
for (const f of scanned) {
  const text = read(f);
  if (text === null) { add('error', f, 0, '无法读取'); continue; }
  const { body, offset } = splitFrontmatter(text);
  for (const { n: raw, s } of visibleLines(body)) {
    const n = raw + offset;
    /* R1 链接 */
    let m;
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(s))) {
      const target = m[1];
      if (/^#|^[a-z]+:|^\S+\.[a-z]+:[0-9]+$/i.test(target)) continue;
      const abs = resolveTarget(f, target);
      if (!abs) continue;
      if (!existsSync(abs)) recordMissing(rel(abs), f, n, '链接 ' + target, s, 'link');
    }
    /* R2 token —— 先剥离 [text](target)：链接已由 R1 校验，链接文字里的相对路径不重复判定 */
    let t;
    const toksrc = s.replace(LINK_RE, ' ');
    TOKEN_RE.lastIndex = 0;
    while ((t = TOKEN_RE.exec(toksrc))) {
      const tok = isPathToken(t[1]);
      if (!tok) continue;
      // 约定：反引号路径一律「仓库根相对」；显式 ./ ../ 才相对当前文档解析
      const isAgentsMd = path.basename(f) === 'AGENTS.md';
      const rootAbs = path.resolve(ROOT, tok);
      const docAbs = isAgentsMd || /^\.?\.\//.test(tok) ? path.resolve(path.dirname(f), tok) : null;
      const abs = existsSync(rootAbs) ? rootAbs : (docAbs && existsSync(docAbs) ? docAbs : rootAbs);
      const rp = rel(abs);
      if (rp.startsWith('..') || rp.startsWith('/')) continue;
      if (!existsSync(rootAbs) && !(docAbs && existsSync(docAbs))) {
        recordMissing(existsSync(rootAbs) ? rp : rel(rootAbs), f, n, '路径 `' + t[1].trim() + '`', s, 'token');
      }
    }
  }
}

/* R3：gitignore 命中 -> info，否则 error */
const ignored = ignoredSet(new Set(missingCandidates.keys()));
for (const [relPath, hits] of missingCandidates) {
  const isIgnored = ignored.has(relPath) || ignored.has(relPath + '/') || ignored.has(relPath + '/x');
  const absentDeclared = hits.some((h) => h.absent);
  const level = (isIgnored || absentDeclared) ? 'info' : 'error';
  const why = isIgnored ? '（被 .gitignore 排除：本地/私有文件，不计为错误）'
    : absentDeclared ? '（正文已声明该路径不存在/已删除，不计为错误）' : '';
  for (const h of hits) add(level, h.file, h.line, h.label + ' 指向不存在的 `' + relPath + '`' + why);
}

/* R4：docs/INDEX.md 双向一致 */
const indexFile = path.join(ROOT, 'docs', 'INDEX.md');
if (!existsSync(indexFile)) {
  add('error', indexFile, 0, 'docs/INDEX.md 不存在（Agent 的唯一定位入口）');
} else {
  const { body } = splitFrontmatter(read(indexFile));
  const linked = new Set();
  let m;
  for (const { n, s } of visibleLines(body)) {
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(s))) {
      const abs = resolveTarget(indexFile, m[1]);
      if (!abs) continue;
      if (abs.startsWith(path.join(ROOT, 'docs') + path.sep) && abs.endsWith('.md')) linked.add(rel(abs));
    }
  }
  const onDisk = docsFiles.filter((f) => rel(f) !== 'docs/INDEX.md').map(rel).sort();
  for (const file of onDisk) {
    if (!linked.has(file)) add('error', indexFile, 0, 'docs 中存在未被 INDEX 收录的文件：`' + file + '`');
  }
  for (const file of [...linked].sort()) {
    if (!onDisk.includes(file) && file !== 'docs/INDEX.md') {
      if (!existsSync(path.join(ROOT, file))) add('error', indexFile, 0, 'INDEX 收录了不存在的文件：`' + file + '`');
    }
  }
}

/* R5 + R7：GENERATED 区 */
const { pkgs } = workspacePackages();
const monoFile = path.join(ROOT, 'docs', 'architecture', 'monorepo.md');
function pkgTable() {
  const wsNames = new Set(pkgs.map((p) => p.name));
  const rows = pkgs.map((p) => {
    const internal = p.deps.filter((d) => wsNames.has(d));
    const consumers = pkgs.filter((q) => q !== p && q.deps.includes(p.name)).map((q) => q.name);
    return '| `' + p.dir + '` | `' + p.name + '` | ' + p.version + ' | ' + (p.private ? 'yes' : 'no') +
      ' | ' + (internal.length ? internal.map((d) => '`' + d + '`').join(' ') : '—') +
      ' | ' + (consumers.length ? consumers.map((d) => '`' + d + '`').join(' ') : '—') + ' |';
  });
  return ['| 目录 | 包名 | 版本 | private | 依赖的 workspace 包 | 被谁依赖 |',
    '|---|---|---|---|---|---|', ...rows].join('\n') + '\n';
}
function pkgGraph() {
  const wsNames = new Set(pkgs.map((p) => p.name));
  const sorted = [...pkgs].sort((a, b) => a.name.localeCompare(b.name));
  const w = Math.max(0, ...sorted.map((p) => p.name.length)) + 2;
  const lines = sorted.map((p) => {
    const internal = p.deps.filter((d) => wsNames.has(d));
    return (p.name + ':').padEnd(w) + (internal.length ? '-> ' + internal.join(', ') : '-> （无内部依赖）');
  });
  const external = [...new Set(pkgs.flatMap((p) => p.deps.filter((d) => !wsNames.has(d) && d.startsWith('@mooc/'))))];
  if (external.length) lines.push('', '> 幽灵依赖（引用 `@mooc/*` 但不在 workspace 清单内）: ' + external.join(', '));
  return ['```text', ...lines, '```', ''].join('\n');
}
if (!existsSync(monoFile)) {
  add('error', monoFile, 0, 'docs/architecture/monorepo.md 不存在');
} else if (pkgs.length) {
  let text = read(monoFile);
  for (const [name, gen] of [['packages', pkgTable()], ['graph', pkgGraph()]]) {
    const r = regionRange(text, 'GENERATED', name);
    if (!r) { add('error', monoFile, 0, '缺少 `<!-- BEGIN GENERATED: ' + name + ' -->` 区'); continue; }
    const cur = r.current.replace(/\s+$/g, '');
    const want = gen.replace(/\s+$/g, '');
    const line = text.slice(0, r.start).split('\n').length;
    if (cur !== want) {
      if (FIX) { text = replaceRegion(text, r, gen); add('info', monoFile, line, 'GENERATED:' + name + ' 已重写'); }
      else add('error', monoFile, line, 'GENERATED:' + name + ' 与真实 package.json 不一致（手改或包结构变化）；跑 `node scripts/docs-check.mjs --fix`');
    }
  }
  if (FIX) { writeFileSync(monoFile, text); fileCache.delete(monoFile); }
}

/* R6 + R7：docs/notes/ frontmatter 与索引 */
const NOTES_STATUSES = new Set(['proposed', 'implemented', 'archived']);
const REQUIRED_FM = ['id', 'title', 'status', 'area', 'date', 'deciders', 'supersedes', 'superseded_by', 'links'];
const notesDir = path.join(ROOT, 'docs', 'notes');
const noteFiles = existsSync(notesDir) ? walk(notesDir, []).filter((f) => f.endsWith('.md') && path.basename(f) !== 'README.md').sort() : [];
const noteRows = [];
for (const f of noteFiles) {
  const text = read(f);
  const { fm } = splitFrontmatter(text);
  if (!fm || !fm.id) { add('error', f, 1, '缺少位于文件首行的 frontmatter（YAML 块必须在第 1 行）'); continue; }
  for (const k of REQUIRED_FM) {
    if (!(k in fm)) add('error', f, 1, 'frontmatter 缺少必填字段 `' + k + '`');
  }
  if (!/^\d{4}$/.test(String(fm.id))) add('error', f, 1, '`id` 必须是 4 位数字，当前 `' + fm.id + '`');
  else if (!path.basename(f).startsWith(fm.id + '-')) add('error', f, 1, '文件名前缀与 `id: ' + fm.id + '` 不一致');
  if (!NOTES_STATUSES.has(fm.status)) add('error', f, 1, '`status` 必须是 proposed|implemented|archived，当前 `' + fm.status + '`');
  if (fm.status === 'implemented' && (!Array.isArray(fm.deciders) || fm.deciders.length === 0)) {
    add('error', f, 1, 'implemented 的决策必须有 `deciders`（谁批准的）');
  }
  if (fm.status === 'archived' && (fm.superseded_by == null || String(fm.superseded_by).trim() === '')) {
    add('error', f, 1, 'archived 必须填 `superseded_by`，或正文写明失效原因');
  }
  for (const key of ['code', 'docs']) {
    for (const p of (fm.links && fm.links[key]) || []) {
      if (!p) continue;
      const abs = path.resolve(ROOT, p);
      if (!existsSync(abs)) {
        if (ignoredSet(new Set([p])).has(p)) add('info', f, 1, 'links.' + key + ' `' + p + '` 被 gitignore 排除（不计为错误）');
        else add('error', f, 1, 'links.' + key + ' 指向不存在的 `' + p + '`');
      }
    }
  }
  noteRows.push({ file: rel(f), id: String(fm.id), title: String(fm.title), status: fm.status, area: fm.area });
}
/* 同一 area 至多 1 条 implemented */
const byArea = new Map();
for (const r of noteRows) {
  if (r.status !== 'implemented') continue;
  if (!byArea.has(r.area)) byArea.set(r.area, []);
  byArea.get(r.area).push(r);
}
for (const [area, list] of byArea) {
  if (list.length > 1) {
    for (const r of list) add('error', path.join(ROOT, r.file), 1, '同一 area `' + area + '` 存在 ' + list.length + ' 条 implemented（' + list.map((x) => x.id).join(', ') + '）：写新 note 用 supersedes 取代旧的');
  }
}
/* superseded_by / supersedes 可解析 */
const idSet = new Map(noteRows.map((r) => [r.id, r]));
for (const f of noteFiles) {
  const { fm } = splitFrontmatter(read(f));
  if (!fm || !fm.id) continue;
  const refs = [];
  if (fm.superseded_by != null && String(fm.superseded_by).trim() !== '') refs.push(['superseded_by', fm.superseded_by]);
  for (const s of (Array.isArray(fm.supersedes) ? fm.supersedes : [])) refs.push(['supersedes', s]);
  for (const [key, val] of refs) {
    const id = String(val).trim();
    if (!idSet.has(id)) add('error', f, 1, '`' + key + ': ' + id + '` 指向不存在的 note id');
    else if (id === String(fm.id)) add('error', f, 1, '`' + key + '` 指向自己');
  }
}
/* CHECKED: notes-index */
const notesReadme = path.join(notesDir, 'README.md');
if (existsSync(notesReadme)) {
  let text = read(notesReadme);
  const r = regionRange(text, 'CHECKED', 'notes-index');
  if (!r) add('error', notesReadme, 0, '缺少 `<!-- BEGIN CHECKED: notes-index -->` 区');
  else {
    const rows = r.current.split('\n').map((line, i) => ({ line, n: text.slice(0, r.start).split('\n').length + i }))
      .filter((o) => /^\|\s*\[\d{4}\]\(/.test(o.line));
    const parsed = rows.map((o) => {
      const cells = o.line.split('|').slice(1, -1).map((c) => c.trim());
      const idm = /^\|\s*\[(\d{4})\]\(([^)]+)\)/.exec(o.line);
      return { n: o.n, id: idm ? idm[1] : '?', href: idm ? idm[2] : '', cells };
    });
    const seen = new Set();
    for (const p of parsed) {
      seen.add(p.id);
      const actual = idSet.get(p.id);
      if (!actual) { add('error', notesReadme, p.n, '索引行 ' + p.id + ' 没有对应的 note 文件'); continue; }
      const file = (/^\[([^\]]+)\]\(([^)]+)\)$/.exec(p.cells[0]) || [])[2] || '';
      if (file && path.posix.normalize(path.posix.join('docs/notes', file)) !== actual.file) {
        add('error', notesReadme, p.n, '索引行 ' + p.id + ' 链接 `' + file + '` 与实际文件 `' + path.posix.basename(actual.file) + '` 不符');
      }
      if (p.cells[2] !== actual.status) add('error', notesReadme, p.n, '索引行 ' + p.id + ' status=`' + p.cells[2] + '` 与 frontmatter `' + actual.status + '` 不一致');
      if (p.cells[3] !== actual.area) add('error', notesReadme, p.n, '索引行 ' + p.id + ' area=`' + p.cells[3] + '` 与 frontmatter `' + actual.area + '` 不一致');
    }
    for (const row of noteRows) {
      if (!seen.has(row.id)) add('error', notesReadme, r.start ? text.slice(0, r.start).split('\n').length : 0, 'note `' + row.id + '` 未出现在索引区');
    }
    if (FIX) {
      const remarkById = new Map(parsed.map((p) => [p.id, p.cells[4] ?? '']));
      const body = ['| id | 标题 | status | area | 备注 |', '|---|---|---|---|---|'];
      for (const row of noteRows) {
        body.push('| [' + row.id + '](./' + path.posix.basename(row.file) + ') | ' + row.title + ' | ' + row.status + ' | ' + row.area + ' | ' + (remarkById.get(row.id) ?? '') + ' |');
      }
      const prose = r.current.split('\n').filter((l) => !/^\|/.test(l)).join('\n').trimEnd();
      text = replaceRegion(text, r, (prose ? prose + '\n\n' : '') + body.join('\n') + '\n');
      writeFileSync(notesReadme, text);
      fileCache.delete(notesReadme);
    }
  }
}

/* R8：根 AGENTS.md 体积 */
const rootAgent = path.join(ROOT, 'AGENTS.md');
if (existsSync(rootAgent)) {
  const size = Buffer.byteLength(read(rootAgent) ?? '', 'utf8');
  if (size > AGENT_SIZE_ERROR) add('error', rootAgent, 0, '根 AGENTS.md ' + size + 'B > ' + AGENT_SIZE_ERROR + 'B，Codex project_doc_max_bytes(≈32KB) 会静默截断');
  else if (size > AGENT_SIZE_WARN) add('warn', rootAgent, 0, '根 AGENTS.md ' + size + 'B > ' + AGENT_SIZE_WARN + 'B，建议下沉细节到 docs/ 或 Skill');
}
for (const f of agentsFiles) {
  if (f === rootAgent) continue;
  const size = Buffer.byteLength(read(f) ?? '', 'utf8');
  if (size > 6144) add('warn', f, 0, '子级 AGENTS.md ' + size + 'B > 6KB，局部规则应保持简短（仅注入 root→cwd 链路）');
}

/* R9：陈旧度 + R10：空壳 */
for (const f of scanned) {
  const text = read(f) ?? '';
  const size = Buffer.byteLength(text, 'utf8');
  if (size < 40 && !LINK_RE.test(text)) add('warn', f, 0, '文件近乎空壳（' + size + 'B，无链接），要么删除要么写内容');
  LINK_RE.lastIndex = 0;
  const mDate = /最后核对[：:]\s*\*{0,2}(\d{4}-\d{2}-\d{2})/.exec(text);
  const d = mDate ? new Date(mDate[1] + 'T00:00:00+08:00') : null;
  if (d) {
    const days = Math.round((TODAY - d) / 86400000);
    if (days > 90) add('info', f, text.slice(0, mDate.index).split('\n').length, '最后核对 ' + mDate[1] + ' 距今 ' + days + ' 天，内容与代码可能已漂移（改动该域代码时顺手复核）');
  }
}

/* ---------------- 输出 ---------------- */
const order = { error: 0, warn: 1, info: 2 };
issues.sort((a, b) => order[a.level] - order[b.level] || a.file.localeCompare(b.file) || a.line - b.line);

if (JSON_MODE) {
  const counts = { error: 0, warn: 0, info: 0 };
  for (const i of issues) counts[i.level]++;
  console.log(JSON.stringify({
    counts,
    scanned: scanned.length,
    packages: pkgs.length,
    notes: noteRows.length,
    issues,
    notesLog: notes,
  }));
  process.exit(0);
}
for (const i of issues) {
  console.log(i.level.toUpperCase().padEnd(5) + '  ' + i.file + ':' + i.line + '  ' + i.msg);
}
for (const n of notes) console.log('NOTE   ' + n);
const c = { error: 0, warn: 0, info: 0 };
for (const i of issues) c[i.level]++;
console.log('\n扫描 ' + scanned.length + ' 个文档 / workspace 包 ' + pkgs.length + ' 个 / note ' + noteRows.length + ' 条');
console.log('error=' + c.error + '  warn=' + c.warn + '  info=' + c.info);
process.exit(c.error > 0 ? 1 : 0);
