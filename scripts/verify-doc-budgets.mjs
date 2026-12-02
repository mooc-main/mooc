#!/usr/bin/env node
/**
 * 常驻文档的上下文预算门禁（借鉴 deepseek-harness 的 doc-budgets，但换单位）。
 *
 * 为什么不用 wc -w：本仓库文档是中文，`wc -w` 按空白切词，一整句无空格的中国话
 * 只算 1 个「词」——AGENTS.md 实测 779 词 / 9730 字节，用它做预算等于没有预算。
 * 这里改用「上下文单位」= CJK 字符数 + 拉丁词数，近似 token 成本，对中英混排都成立。
 *
 * 棘轮：上限只准降不准升。--tighten 按当前用量+余量下调；上调必须手改 manifest
 * 并在提交信息里给理由（抬上限是文档变胖的唯一出口，必须留下痕迹）。
 *
 * 用法：
 *   node scripts/verify-doc-budgets.mjs              校验（超限即失败）
 *   node scripts/verify-doc-budgets.mjs --list       打印用量表 + 余量
 *   node scripts/verify-doc-budgets.mjs --tighten    只下调过高的上限（不会上调）
 *   node scripts/verify-doc-budgets.mjs --manifest p 指定 manifest（测试用）
 * 退出码：0 通过 / 1 超限或缺文件 / 2 工具跑不起来
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const LIST = argv.includes('--list');
const TIGHTEN = argv.includes('--tighten');
const mIdx = argv.indexOf('--manifest');
const MANIFEST = mIdx >= 0 && argv[mIdx + 1]
  ? path.resolve(ROOT, argv[mIdx + 1])
  : path.join(ROOT, 'scripts', 'doc-budgets.json');

// CJK 统一表意文字 + 扩展 A + 兼容 + 假名 + 谚文
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af]/g;
/** 上下文单位：CJK 按字计，其余按空白切词计。 */
function countUnits(text) {
  const cjk = (text.match(CJK) || []).length;
  const latin = (text.replace(CJK, ' ').match(/[A-Za-z0-9_$@.+\-/\\]+/g) || []).length;
  return cjk + latin;
}

if (!existsSync(MANIFEST)) {
  console.error('verify-doc-budgets: 找不到 manifest ' + path.relative(ROOT, MANIFEST));
  process.exit(2);
}
let doc;
try {
  doc = JSON.parse(readFileSync(MANIFEST, 'utf8'));
} catch (e) {
  console.error('verify-doc-budgets: manifest 解析失败：' + e.message);
  process.exit(2);
}
const ceilings = doc.ceilings || {};
const headroom = Number(doc.policy && doc.policy.headroom) || 0.15;
const rows = [];
const failures = [];
const lowered = [];

for (const [rel, ceiling] of Object.entries(ceilings)) {
  if (!Number.isInteger(ceiling) || ceiling <= 0) {
    rows.push('BAD   ' + String(ceiling).padStart(6) + '          ' + rel);
    failures.push(rel + ': 上限必须是正整数，当前 `' + ceiling + '`');
    continue;
  }
  const abs = path.join(ROOT, rel);
  if (!existsSync(abs)) {
    rows.push('MISS  ' + String(ceiling).padStart(6) + '          ' + rel);
    failures.push(rel + ': 被预算的文件不存在（改名/删除了？同一改动里更新 scripts/doc-budgets.json）');
    continue;
  }
  const used = countUnits(readFileSync(abs, 'utf8'));
  const margin = (ceiling - used) / ceiling;
  const flag = used > ceiling ? 'OVER' : margin < headroom ? 'LOW ' : 'ok  ';
  rows.push(flag + '  ' + String(used).padStart(6) + ' /' + String(ceiling).padEnd(6) + ' ' + Math.round(margin * 100) + '%  ' + rel);
  if (used > ceiling) {
    failures.push(rel + ': ' + used + ' 单位 超过上限 ' + ceiling + '（超 ' + (used - ceiling) + '）——按 docs/AGENTS.md 式分层处置：先搬迁、再压缩、最后才抬上限');
  }
  if (TIGHTEN) {
    // 与 --list 的 LOW 判据同式：余量按「占上限的百分比」计，非占已用量
    const target = Math.ceil((used / (1 - headroom)) / 10) * 10;
    if (target < ceiling) {
      ceilings[rel] = target;
      lowered.push(rel + ': ' + ceiling + ' → ' + target);
    }
  }
}

if (LIST || TIGHTEN) console.log(rows.join('\n'));

if (TIGHTEN) {
  if (lowered.length === 0) {
    console.log('\n所有上限已在余量范围内，manifest 未改动。');
    process.exit(0);
  }
  doc.ceilings = ceilings;
  doc._tightened = 'by scripts/verify-doc-budgets.mjs --tighten（只下调，余量 ' + Math.round(headroom * 100) + '%）';
  writeFileSync(MANIFEST, JSON.stringify(doc, null, 2) + '\n');
  console.log('\n已下调上限：\n  ' + lowered.join('\n  '));
  process.exit(0);
}

if (failures.length > 0) {
  console.error('verify-doc-budgets 失败：\n');
  for (const f of failures) console.error('  ' + f);
  console.error('\n看用量：node scripts/verify-doc-budgets.mjs --list');
  process.exit(1);
}
if (LIST) process.exit(0);
console.log('verify-doc-budgets: ' + Object.keys(ceilings).length + ' 篇常驻文档均在预算内。');
process.exit(0);
