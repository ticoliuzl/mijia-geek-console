// 把极客版规则转换成 workflow 图描述（JSON），交给外部流程图渲染器生成独立 HTML。
// 渲染器 CLI 路径来自环境变量 DIAGRAM_RENDERER，或 config.local.json 的 diagramRenderer。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function rendererPath() {
  if (process.env.DIAGRAM_RENDERER) return process.env.DIAGRAM_RENDERER;
  try {
    const cfg = path.join(path.dirname(fileURLToPath(import.meta.url)), 'config.local.json');
    return JSON.parse(fs.readFileSync(cfg, 'utf8')).diagramRenderer;
  } catch { return undefined; }
}
export const diagramAvailable = () => { const p = rendererPath(); return !!p && fs.existsSync(p); };

// 节点分类：决定泳道和语义类型
const KIND = {
  alarmClock: 'trigger', onLoad: 'trigger', deviceInput: 'trigger', varChange: 'trigger', deviceInputSetVar: 'trigger',
  deviceGet: 'cond', timeRange: 'cond', statusLast: 'cond', logicAnd: 'cond', logicOr: 'cond', logicNot: 'cond',
  condition: 'cond', register: 'cond', varGet: 'cond', deviceGetSetVar: 'cond',
  deviceOutput: 'action', varSetNumber: 'action', varSetString: 'action',
  delay: 'flow', signalOr: 'flow', eventSequence: 'flow', counter: 'flow', onlyNTimes: 'flow', loop: 'flow', modeSwitch: 'flow',
};
const LABEL = {
  alarmClock: '定时', onLoad: '本自动化启用时', deviceInput: '事件发生', varChange: '变量值更新', deviceInputSetVar: '设备触发赋值',
  deviceGet: '查询当前状态', timeRange: '时间段', statusLast: '状态维持', logicAnd: '满足全部条件', logicOr: '满足任一条件',
  logicNot: '状态取反', condition: '当-如果-就', register: '自定义状态', varGet: '查询变量值', deviceGetSetVar: '查询并赋值',
  deviceOutput: '执行操作', varSetNumber: '数值运算', varSetString: '文本拼接', delay: '延时', signalOr: '任一事件发生',
  eventSequence: '事件先后发生', counter: '达到指定次数', onlyNTimes: '最多触发 N 次', loop: '循环', modeSwitch: '模式切换',
};
const TYPE_OF = { trigger: 'frontend', cond: 'cloud', action: 'backend', flow: 'database' };
const LANES = [
  { id: 'trigger', label: '触发' },
  { id: 'cond', label: '条件判断' },
  { id: 'action', label: '执行动作' },
];
const OPS = { '=': '=', '!=': '≠', '>': '>', '>=': '≥', '<': '<', '<=': '≤', include: '为', between: '介于' };
const PORT_LABEL = {
  output: '满足', output2: '不满足', met: '满足', unmet: '不满足', trigger: '', input: '',
};
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

// 文本长度预算：CJK 计 2 个单位
const units = (s) => [...String(s)].reduce((n, c) => n + (/[\u2E80-\uFFFF]/.test(c) ? 2 : 1), 0);
function fit(s, max) {
  s = String(s ?? '');
  if (units(s) <= max) return s;
  let out = '';
  for (const c of s) { if (units(out + c + '…') > max) break; out += c; }
  return out + '…';
}
const safeId = (id) => 'n_' + String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
const hm = (t) => `${String(t?.hour ?? 0).padStart(2, '0')}:${String(t?.minute ?? 0).padStart(2, '0')}`;
const dur = (ms) => (ms >= 60000 && ms % 60000 === 0 ? `${ms / 60000} 分钟` : `${ms / 1000} 秒`);

function fmtVal(v, pinfo) {
  if (Array.isArray(v)) return v.map((x) => fmtVal(x, pinfo)).join('/');
  if (pinfo?.values && v in pinfo.values) return pinfo.values[v];
  if (typeof v === 'boolean') return v ? '开' : '关';
  const unit = { seconds: '秒', minutes: '分钟', percentage: '%', lux: 'lux', kelvin: 'K' }[pinfo?.unit] ?? '';
  return `${v}${unit && unit !== '%' ? ' ' : ''}${unit}`;
}

// 返回节点的人类可读描述 { device, what, cond }
export function describe(n, devices, specs) {
  const p = n.props ?? {};
  const sp = specs[n.cfg?.urn];
  const device = p.did ? (devices[p.did]?.name ?? p.did) : '';
  let what = '', cond = '';
  if (p.siid != null && p.piid != null) {
    const pi = sp?.props?.[`${p.siid}.${p.piid}`];
    what = pi?.name ?? `属性 ${p.siid}.${p.piid}`;
    if ('operator' in p) cond = `${OPS[p.operator] ?? p.operator} ${fmtVal(p.v1, pi)}${p.v2 != null ? ` ~ ${fmtVal(p.v2, pi)}` : ''}`;
    else if ('value' in p) cond = `设为 ${fmtVal(p.value, pi)}`;
  } else if (p.siid != null && p.eiid != null) {
    what = sp?.events?.[`${p.siid}.${p.eiid}`]?.name ?? `事件 ${p.siid}.${p.eiid}`;
    cond = (p.arguments ?? []).filter((a) => 'operator' in a)
      .map((a) => fmtVal(a.v1, sp?.props?.[`${p.siid}.${a.piid}`])).join('·');
  } else if (p.siid != null && p.aiid != null) {
    what = sp?.actions?.[`${p.siid}.${p.aiid}`]?.name ?? `动作 ${p.siid}.${p.aiid}`;
  }
  if (n.type === 'timeRange' && p.start) {
    cond = `${hm(p.start)}~${hm(p.end)}`;
    if (p.filter?.day) cond += ` 周${p.filter.day.map((d) => WEEK[d]).join('')}`;
    if (p.filter?.inHoliday != null) cond += p.filter.inHoliday ? ' 节假日' : ' 工作日';
  }
  if (n.type === 'alarmClock' && p.time) cond = hm(p.time);
  if ((n.type === 'delay' || n.type === 'statusLast') && p.timeout != null) cond = dur(p.timeout);
  return { device, what, cond };
}

// 详细说明，供流程图的节点详情显示
function detailOf(n, d, specs) {
  const p = n.props ?? {};
  const parts = [`${LABEL[n.type] ?? n.type}`];
  if (d.device) parts.push(`设备：${d.device}（${p.did}）`);
  if (d.what) parts.push(`${p.eiid != null ? '事件' : p.aiid != null ? '动作' : '属性'}：${d.what}`);
  if (p.eiid != null) {
    const sp = specs[n.cfg?.urn];
    for (const a of p.arguments ?? []) {
      if (!('operator' in a)) continue;
      const pi = sp?.props?.[`${p.siid}.${a.piid}`];
      parts.push(`参数 ${pi?.name ?? a.piid} ${OPS[a.operator] ?? a.operator} ${fmtVal(a.v1, pi)}`);
    }
  } else if (d.cond) parts.push(`条件：${d.cond}`);
  return parts.join('；');
}

// 找最长的「触发 → … → 动作」路径作为主路径
function longestPath(ids, edges) {
  const out = new Map(ids.map((id) => [id, []]));
  for (const e of edges) out.get(e.from)?.push(e.to);
  const memo = new Map();
  const visiting = new Set();
  const walk = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return [id];
    visiting.add(id);
    let best = [id];
    for (const t of out.get(id) ?? []) {
      const p = walk(t);
      if (p.length + 1 > best.length) best = [id, ...p];
    }
    visiting.delete(id);
    memo.set(id, best);
    return best;
  };
  let best = [];
  for (const id of ids) { const p = walk(id); if (p.length > best.length) best = p; }
  return best.length >= 2 ? best : undefined;
}

export function ruleToWorkflow({ title, nodes, removed = [], diff = null, devices, specs, output }) {
  const status = (id) => diff?.added?.includes(id) ? 'added' : diff?.changed?.includes(id) ? 'modified' : undefined;
  const all = [...nodes.map((n) => [n, status(n.id)]), ...removed.map((n) => [n, 'removed'])]
    .filter(([n]) => n.type !== 'nop');
  const wNodes = [], wEdges = [];
  const exists = new Set(all.map(([n]) => n.id));
  let needReject = false;
  const lanesUsed = new Set();

  for (const [n, change] of all) {
    const kind = KIND[n.type] ?? 'flow';
    const lane = kind === 'flow' ? 'cond' : kind;
    lanesUsed.add(lane);
    const d = describe(n, devices, specs);
    const label = fit(d.device || LABEL[n.type] || n.type, 40);
    const sub = [d.device ? d.what : '', d.cond].filter(Boolean).join(' ') || (d.device ? LABEL[n.type] : '');
    const node = {
      id: safeId(n.id), lane, type: TYPE_OF[kind], label,
      detail: detailOf(n, d, specs),
    };
    if (sub) node.sublabel = fit(sub, 48);
    node.tag = fit(LABEL[n.type] ?? n.type, 16);
    if (change) node.change = change;
    if (n.type === 'deviceInput' || n.type === 'alarmClock' || n.type === 'onLoad') node.icon = 'start';
    if (n.type === 'deviceOutput') node.icon = 'success';
    if (n.type === 'delay') node.icon = 'clock';
    wNodes.push(node);

    for (const [port, targets] of Object.entries(n.outputs ?? {})) {
      for (const t of targets ?? []) {
        const [tid] = String(t).split('.');
        if (!exists.has(tid)) continue;
        // 只有条件节点的 output 表示「满足」；触发、动作、流程节点的 output 只是向后传递
        const label = kind === 'trigger' ? '触发'
          : kind === 'cond' ? (PORT_LABEL[port] || '满足')
          : kind === 'action' ? '完成后'
          : n.type === 'delay' ? '延时到' : '继续';
        const e = { id: `e_${wEdges.length}`, from: safeId(n.id), to: safeId(tid), label };
        if (port === 'output2' || port === 'unmet') { e.role = 'branch'; e.variant = 'dashed'; }
        if (change === 'removed') e.change = 'removed';
        wEdges.push(e);
      }
    }
    // 条件节点没有接「不满足」分支时，画出「不执行」结果，让拦截条件出现在图上
    if (['deviceGet', 'timeRange', 'statusLast', 'logicAnd', 'logicOr', 'logicNot', 'varGet'].includes(n.type)
      && change !== 'removed' && !(n.outputs?.output2?.length) ) {
      needReject = true;
      wEdges.push({ id: `e_${wEdges.length}`, from: safeId(n.id), to: 'rejected', label: '不满足', role: 'error', variant: 'security' });
    }
  }

  const lanes = LANES.filter((l) => lanesUsed.has(l.id));
  if (needReject) {
    lanes.push({ id: 'ex', label: '未执行', variant: 'exception' });
    wNodes.push({ id: 'rejected', lane: 'ex', type: 'security', icon: 'stop', label: '不执行', sublabel: '规则就此结束', detail: '任一条件不满足时，这次触发不会执行任何动作。' });
  }

  const ids = wNodes.filter((x) => x.id !== 'rejected' && x.change !== 'removed').map((x) => x.id);
  const mainPath = longestPath(ids, wEdges.filter((e) => e.to !== 'rejected' && e.role !== 'branch' && e.change !== 'removed'));
  if (mainPath) {
    for (let i = 0; i < mainPath.length - 1; i++) {
      const e = wEdges.find((x) => x.from === mainPath[i] && x.to === mainPath[i + 1]);
      if (e) e.variant = 'emphasis';
    }
  }

  // 卡片：说明触发过滤条件
  const items = [];
  for (const [n, change] of all) {
    if (change === 'removed' || n.type !== 'deviceInput') continue;
    const d = describe(n, devices, specs);
    items.push(fit(`${d.device}：仅「${d.what}${d.cond ? ' ' + d.cond : ''}」时触发`, 96));
  }
  const cards = items.length ? [{ dot: 'cyan', title: '触发过滤', items: items.slice(0, 4) }] : undefined;

  const doc = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: {
      title: fit(title, 60),
      locale: 'zh-CN',
      output,
      quality_profile: 'showcase',
      feedback_links: false,
      legend: { entries: {
        frontend: { label: '触发' }, cloud: { label: '条件' }, backend: { label: '动作' },
        database: { label: '流程控制' }, security: { label: '未执行' },
      } },
    },
    lanes,
    nodes: wNodes,
    edges: wEdges,
    layout: { mode: 'auto' },
  };
  if (mainPath) doc.mainPath = mainPath;
  if (cards) doc.cards = cards;
  return doc;
}

function run(args, cwd) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [rendererPath(), ...args], { cwd });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

// 对生成的 HTML 做两处本地调整（不修改渲染器本身）：
// 1. 语义透镜原本只显示内置类型名（前端/后端…），改为优先使用图例里的自定义名称（触发/条件…）。
// 2. 隐藏引导面板里的项目推广栏。
export function postProcess(file) {
  let html = fs.readFileSync(file, 'utf8');
  const fnHead = 'function viewerKindLabel(value) {';
  if (html.split(fnHead).length === 2) {
    html = html.replace(fnHead, fnHead
      + "\n      try { var __lg = document.querySelector('[data-legend-kind=\"' + CSS.escape(String(value || '').toLowerCase()) + '\"][data-legend-label]');"
      + " if (__lg && __lg.getAttribute('data-legend-label')) return __lg.getAttribute('data-legend-label'); } catch (_) {}");
  } else {
    console.warn('postProcess: 未找到 viewerKindLabel，透镜名称保持默认');
  }
  html = html.replace('</head>', '<style>.diagram-guide-credit{display:none!important}</style>\n</head>');
  fs.writeFileSync(file, html);
}

// 生成 HTML；showcase 质量门不过时退回 standard。返回 { html, quality } 或抛错。
export async function renderWorkflow(doc, { baseDir, slug }) {
  const bin = rendererPath();
  if (!bin || !fs.existsSync(bin)) throw new Error('未配置流程图渲染器：请设置 DIAGRAM_RENDERER 或 config.local.json 的 diagramRenderer');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const rel = path.join('diagrams', `workflow-${slug}-${stamp}`);
  const folder = path.join(baseDir, rel);
  fs.mkdirSync(folder, { recursive: true });
  const errors = [];
  for (const quality of ['showcase', 'standard']) {
    const outDir = quality === 'showcase' ? folder : path.join(folder, 'review-1');
    fs.mkdirSync(outDir, { recursive: true });
    const relOut = path.join(path.relative(baseDir, outDir), `${slug}.html`);
    const cand = { ...doc, meta: { ...doc.meta, output: relOut, quality_profile: quality } };
    const candPath = path.join(outDir, 'candidate.json');
    fs.writeFileSync(candPath, JSON.stringify(cand, null, 2));
    const r = await run(['finalize', 'workflow', path.relative(baseDir, candPath), relOut, '--quality', quality, '--json'], baseDir);
    if (r.code === 0) {
      postProcess(path.join(baseDir, relOut));
      return { html: relOut, quality, folder: rel };
    }
    errors.push(`[${quality}] ${(r.out || r.err).slice(0, 1500)}`);
  }
  throw new Error(`流程图生成失败：\n${errors.join('\n')}`);
}
