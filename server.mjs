// 米家极客版控制台：本地网页 + HTTP 接口。
// 读操作（get* 接口）直接执行；写操作进入"待确认"队列，必须在网页上点"批准"才会写入网关。
//
// 用法：node server.mjs <网关IP> [--port 8787] [--show]
//      网关IP 也可以用环境变量 MIJIA_GATEWAY 指定
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openGateway } from './gateway.mjs';
import { ruleToWorkflow, renderWorkflow, diagramAvailable } from './diagram.mjs';

const args = process.argv.slice(2);
// 网关地址：第一个参数，或环境变量 MIJIA_GATEWAY
const ip = args[0] && !args[0].startsWith('--') ? args[0] : process.env.MIJIA_GATEWAY;
if (!ip || !/^[\w.-]+(:\d+)?$/.test(ip)) {
  console.error('用法：node server.mjs <网关IP> [--port 8787] [--show]，或设置环境变量 MIJIA_GATEWAY');
  process.exit(1);
}
const port = Number(args[args.indexOf('--port') + 1]) || 8787;
const show = args.includes('--show');
const dir = path.dirname(fileURLToPath(import.meta.url));
const backupDir = path.join(dir, 'rules', 'backup');

// ---------------- 状态 ----------------
const state = {
  ip,
  connected: false,
  devices: {},
  rules: [],        // getGraphList 返回的 cfg 列表
  graphs: {},       // id -> { id, nodes, cfg }
  pending: [],      // 待确认的写操作
  log: [],
  focus: null,      // { kind: 'rule'|'pending', id }
};
let seq = 1;
const clients = new Set();

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
function addLog(entry) {
  const e = { id: seq++, time: Date.now(), ...entry };
  state.log.push(e);
  if (state.log.length > 500) state.log.shift();
  broadcast('log', e);
  return e;
}
function updateLog(e, patch) {
  Object.assign(e, patch);
  broadcast('log', e);
}
const snapshot = () => ({
  ip: state.ip, connected: state.connected, devices: state.devices, rules: state.rules,
  graphs: state.graphs, pending: state.pending, log: state.log, focus: state.focus,
  diagramAvailable: diagramAvailable(),
  settings,
});
const pushState = () => broadcast('state', snapshot());

// ---------------- 网关 ----------------
console.log(`正在加载网关网页 http://${ip} ……`);
const gw = await openGateway(ip, {
  show,
  onClose() {
    state.connected = false;
    addLog({ kind: 'system', level: 'error', title: '与网关的连接已断开，请重新输入登录码' });
    pushState();
  },
});

async function gwCall(method, params, { title, silent } = {}) {
  const e = silent ? null : addLog({ kind: 'call', title: title ?? method, method, params, status: 'running' });
  const t0 = Date.now();
  try {
    const result = await gw.call(method, params, 15000);
    if (e) updateLog(e, { status: 'ok', ms: Date.now() - t0 });
    return result;
  } catch (err) {
    if (e) updateLog(e, { status: 'error', ms: Date.now() - t0, error: err.message });
    throw err;
  }
}

const listOf = (r) => (Array.isArray(r) ? r : (r?.list ?? r?.graphList ?? Object.values(r ?? {})));

async function refreshAll() {
  const dev = await gwCall('getDevList', {}, { title: '读取设备列表' });
  state.devices = dev?.devList ?? {};
  await refreshRules();
}
async function refreshRules() {
  state.rules = listOf(await gwCall('getGraphList', {}, { title: '读取规则列表' }));
  const graphs = {};
  for (const cfg of state.rules) {
    const g = await gwCall('getGraph', { id: cfg.id }, { title: `读取规则「${cfg.userData?.name ?? cfg.id}」` });
    graphs[cfg.id] = { id: cfg.id, nodes: g?.nodes ?? [], cfg };
  }
  state.graphs = graphs;
  pushState();
}

// ---------------- 待确认的写操作 ----------------
function diffNodes(oldNodes = [], newNodes = []) {
  const om = new Map(oldNodes.map((n) => [n.id, n]));
  const nm = new Map(newNodes.map((n) => [n.id, n]));
  const added = [], removed = [], changed = [];
  for (const [id, n] of nm) {
    if (!om.has(id)) added.push(id);
    else if (JSON.stringify(om.get(id)) !== JSON.stringify(n)) changed.push(id);
  }
  for (const id of om.keys()) if (!nm.has(id)) removed.push(id);
  return { added, removed, changed };
}

function checkLinks(nodes) {
  const ids = new Map(nodes.map((n) => [n.id, n]));
  const problems = [];
  for (const n of nodes) {
    for (const [out, targets] of Object.entries(n.outputs ?? {})) {
      for (const t of targets ?? []) {
        const [tid, port] = String(t).split('.');
        const target = ids.get(tid);
        if (!target) problems.push(`${n.id}.${out} 连到了不存在的节点 ${tid}`);
        else if (!(port in (target.inputs ?? {}))) problems.push(`${n.id}.${out} 连到了 ${tid} 不存在的输入口 ${port}`);
      }
    }
  }
  return problems;
}

// ---------------- 设置（保存在 config.local.json） ----------------
const configFile = path.join(dir, 'config.local.json');
function readConfig() { try { return JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch { return {}; } }
const settings = {
  approvalMode: readConfig().approvalMode === 'auto' ? 'auto' : 'manual',
  // 自动批准模式下，删除规则是否也自动执行；默认仍需人工确认
  autoApproveDelete: readConfig().autoApproveDelete === true,
};
function saveSettings(patch) {
  if ('approvalMode' in patch) {
    if (!['manual', 'auto'].includes(patch.approvalMode)) throw new Error('approvalMode 只能是 manual 或 auto');
    settings.approvalMode = patch.approvalMode;
  }
  if ('autoApproveDelete' in patch) settings.autoApproveDelete = patch.autoApproveDelete === true;
  fs.writeFileSync(configFile, JSON.stringify({ ...readConfig(), ...settings }, null, 2));
  addLog({ kind: 'system', level: settings.approvalMode === 'auto' ? 'warn' : undefined,
    title: settings.approvalMode === 'auto' ? '批准方式已改为：自动批准（校验通过即写入）' : '批准方式已改为：逐条人工批准' });
  pushState();
  // 切到自动时，把当前排队中且校验通过的操作一并处理
  if (settings.approvalMode === 'auto') autoApprove(state.pending.filter((x) => x.status === 'pending'));
}

// ---------------- 待确认的写操作 ----------------
const WRITE_METHODS = new Set(['setGraph', 'deleteGraph', 'changeGraphConfig']);

// 新建规则时可以省略 id 和 cfg：自动分配不重复的 id，并补齐默认配置
let lastRuleId = 0;
function newRuleId() {
  let id = Date.now();
  while (id <= lastRuleId || state.graphs[String(id)] || state.pending.some((x) => String(x.params?.id) === String(id))) id++;
  lastRuleId = id;
  return String(id);
}
function normalizeRule(params) {
  const r = { ...params };
  if (!r.id) r.id = r.cfg?.id ? String(r.cfg.id) : newRuleId();
  r.id = String(r.id);
  if (!r.cfg) {
    r.cfg = {
      id: r.id,
      userData: { name: String(r.name ?? `新规则 ${r.id}`), transform: { x: 0, y: 0, scale: 1, rotate: 0 }, lastUpdateTime: Date.now(), version: 0 },
      uiType: 'test',
      enable: r.enable === true,
    };
  }
  delete r.name;
  delete r.enable;
  return r;
}

async function buildPending({ method, params, title, note, batchId }) {
  if (!/^\w+$/.test(method) || method.startsWith('get')) throw new Error(`不是写操作：${method}`);
  if (method === 'setGraph') params = normalizeRule(params ?? {});
  const p = { id: String(seq++), method, params, title: title ?? method, note, batchId, status: 'pending', createdAt: Date.now() };
  if (method === 'setGraph') {
    if (!Array.isArray(params.nodes)) throw new Error('setGraph 参数应为 { id, nodes, cfg }');
    if (String(params.cfg.id) !== String(params.id)) throw new Error('cfg.id 必须与 id 相同');
    if (!title) p.title = `${state.graphs[params.id] ? '更新' : '新建'}「${params.cfg.userData?.name ?? params.id}」`;
    const old = state.graphs[params.id];
    p.isNew = !old;
    p.diff = diffNodes(old?.nodes, params.nodes);
    const linkProblems = checkLinks(params.nodes);
    const v = await gw.validate(params);
    p.validation = { ok: linkProblems.length === 0 && v.ok !== false, validator: v, linkProblems };
  }
  return p;
}

// items: [{ method, params, title, note }]，同一批共享 batchId
async function createPendingMany(items, batchTitle) {
  if (!Array.isArray(items) || !items.length) throw new Error('items 不能为空');
  if (items.length > 50) throw new Error('一批最多 50 项');
  const batchId = items.length > 1 ? `b${seq++}` : undefined;
  // 先全部校验通过再入队，避免一批只进去一半
  const built = [];
  const ids = new Set();
  for (const it of items) {
    const p = await buildPending({ ...it, batchId });
    if (p.method === 'setGraph') {
      if (ids.has(p.params.id)) throw new Error(`同一批里有重复的规则 id：${p.params.id}`);
      ids.add(p.params.id);
    }
    built.push(p);
  }
  state.pending.push(...built);
  const label = batchTitle || (built.length > 1 ? `${built.length} 项操作` : built[0].title);
  if (settings.approvalMode === 'manual') {
    addLog({ kind: 'pending', level: 'warn', title: `等待你确认：${label}`, pendingId: built[0].id });
  }
  const firstGraph = built.find((x) => x.method === 'setGraph');
  if (firstGraph) state.focus = { kind: 'pending', id: firstGraph.id };
  pushState();
  if (settings.approvalMode === 'auto') autoApprove(built);
  return built;
}

function autoApprove(list) {
  const waiting = list.filter((x) => x.status === 'pending');
  const reason = (x) => (x.method === 'setGraph' && !x.validation?.ok ? '校验未通过'
    : x.method === 'deleteGraph' && !settings.autoApproveDelete ? '删除需人工确认' : null);
  const ok = waiting.filter((x) => !reason(x));
  for (const x of waiting.filter(reason)) addLog({ kind: 'pending', level: 'warn', title: `${reason(x)}，未自动写入，等待你确认：${x.title}`, pendingId: x.id });
  if (ok.length) approveMany(ok.map((x) => x.id), 'auto').catch(() => {});
}

// 所有写入串行执行
let writeQueue = Promise.resolve();
function enqueue(job) {
  const run = writeQueue.then(job);
  writeQueue = run.catch(() => {});
  return run;
}

async function writeOne(p, by) {
  p.status = 'running';
  p.approvedBy = by;
  pushState();
  try {
    // 覆盖、删除、启停已有规则前，先把网关上的原规则备份到本地
    const target = p.params?.id;
    if (WRITE_METHODS.has(p.method) && target && state.graphs[target]) {
      fs.mkdirSync(backupDir, { recursive: true });
      const file = path.join(backupDir, `${target}_${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(state.graphs[target], null, 2));
      addLog({ kind: 'system', title: `已备份原规则到 ${path.relative(dir, file)}` });
    }
    p.result = await gwCall(p.method, p.params, { title: `${by === 'auto' ? '自动写入' : '写入'}：${p.title}` });
    p.status = 'done';
    addLog({ kind: 'system', level: 'ok', title: `已完成：${p.title}` });
  } catch (e) {
    p.status = 'failed';
    p.error = e.message;
    addLog({ kind: 'system', level: 'error', title: `失败：${p.title}`, error: e.message });
  }
  pushState();
}

function approveMany(ids, by = 'user') {
  const list = ids.map((id) => state.pending.find((x) => x.id === id)).filter((x) => x && x.status === 'pending');
  if (!list.length) return Promise.reject(new Error('没有可批准的操作'));
  for (const x of list) x.status = 'queued';
  pushState();
  return enqueue(async () => {
    for (const x of list) await writeOne(x, by);
    if (list.some((x) => WRITE_METHODS.has(x.method))) await refreshRules().catch(() => {});
    const lastGraph = [...list].reverse().find((x) => x.method === 'setGraph' && x.status === 'done');
    if (lastGraph) state.focus = { kind: 'rule', id: lastGraph.params.id };
    pushState();
  });
}

function rejectMany(ids) {
  const list = ids.map((id) => state.pending.find((x) => x.id === id)).filter((x) => x && x.status === 'pending');
  if (!list.length) throw new Error('没有可拒绝的操作');
  for (const x of list) { x.status = 'rejected'; addLog({ kind: 'system', title: `已拒绝：${x.title}` }); }
  pushState();
}

// ---------------- 设备规格（属性中文名） ----------------
const specCache = new Map();
async function getSpec(urn) {
  if (specCache.has(urn)) return specCache.get(urn);
  const job = (async () => {
    const enc = encodeURIComponent(urn);
    const [inst, lang] = await Promise.all([
      fetch(`https://miot-spec.org/miot-spec-v2/instance?type=${enc}`).then((r) => r.json()),
      fetch(`https://miot-spec.org/instance/v2/multiLanguage?urn=${enc}`).then((r) => r.json()).catch(() => ({})),
    ]);
    const zh = lang?.data?.zh_cn ?? {};
    const k3 = (n) => String(n).padStart(3, '0');
    const spec = { props: {}, actions: {}, events: {}, services: {} };
    for (const s of inst.services ?? []) {
      const sk = `service:${k3(s.iid)}`;
      spec.services[s.iid] = zh[sk] ?? s.description;
      for (const p of s.properties ?? []) {
        const pk = `${sk}:property:${k3(p.iid)}`;
        const values = {};
        (p['value-list'] ?? []).forEach((v, i) => { values[v.value] = zh[`${pk}:valuelist:${k3(i)}`] ?? v.description; });
        spec.props[`${s.iid}.${p.iid}`] = { name: zh[pk] ?? p.description, format: p.format, unit: p.unit, values, range: p['value-range'] };
      }
      for (const a of s.actions ?? []) spec.actions[`${s.iid}.${a.iid}`] = { name: zh[`${sk}:action:${k3(a.iid)}`] ?? a.description, in: a.in };
      for (const ev of s.events ?? []) spec.events[`${s.iid}.${ev.iid}`] = { name: zh[`${sk}:event:${k3(ev.iid)}`] ?? ev.description };
    }
    return spec;
  })();
  specCache.set(urn, job);
  job.catch(() => specCache.delete(urn));
  return job;
}

// ---------------- 流程图 ----------------
let diagramQueue = Promise.resolve();
const PRESETS = ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook'];
async function makeDiagram(kind, id, preset = 'classic') {
  let title, nodes, removed = [], diff = null, slug;
  if (kind === 'pending') {
    const p = state.pending.find((x) => x.id === id && x.method === 'setGraph');
    if (!p) throw new Error('找不到这份草稿');
    const old = state.graphs[p.params.id];
    title = `${p.params.cfg?.userData?.name ?? p.params.id}（草稿）`;
    nodes = p.params.nodes;
    if (!p.isNew) {
      diff = p.diff;
      removed = (p.diff?.removed ?? []).map((nid) => old?.nodes.find((n) => n.id === nid)).filter(Boolean);
    }
    slug = `draft-${p.params.id}`;
  } else {
    const g = state.graphs[id];
    if (!g) throw new Error('找不到这条规则');
    title = g.cfg.userData?.name ?? g.id;
    nodes = g.nodes;
    slug = `rule-${g.id}`;
  }
  if (!nodes.length) throw new Error('规则里没有节点，无法生成流程图');
  const specs = {};
  for (const urn of new Set([...nodes, ...removed].map((n) => n.cfg?.urn).filter(Boolean))) {
    specs[urn] = await getSpec(urn).catch(() => undefined);
  }
  const doc = ruleToWorkflow({ title, nodes, removed, diff, devices: state.devices, specs, output: 'x.html' });
  // 流程图沿用控制台当前的画面风格；经典是默认值，不必写
  if (PRESETS.includes(preset) && preset !== 'classic') doc.meta.visual_preset = preset;
  const e = addLog({ kind: 'call', title: `生成流程图「${title}」`, status: 'running' });
  const t0 = Date.now();
  // 渲染串行执行，避免同时占用浏览器和同一输出目录
  const job = diagramQueue.then(() => renderWorkflow(doc, { baseDir: dir, slug }));
  diagramQueue = job.catch(() => {});
  try {
    const r = await job;
    const url = '/' + r.html.split(path.sep).join('/');
    updateLog(e, { status: 'ok', ms: Date.now() - t0, title: `已生成流程图「${title}」${r.quality === 'standard' ? '（标准质量）' : ''}`, link: url });
    return { url, quality: r.quality };
  } catch (err) {
    updateLog(e, { status: 'error', ms: Date.now() - t0, error: err.message.slice(0, 400) });
    throw err;
  }
}

// ---------------- HTTP ----------------
const json = (res, code, data) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};
async function readBody(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 5e6) throw new Error('请求体过大'); }
  return s ? JSON.parse(s) : {};
}
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

const server = http.createServer(async (req, res) => {
  // 只接受本机访问，防止 DNS rebinding
  if (!allowedHosts.has(req.headers.host)) return json(res, 403, { error: 'forbidden host' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(dir, 'public', 'index.html')));
    }
    if (req.method === 'GET' && p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && p.startsWith('/diagrams/') && p.endsWith('.html')) {
      // 只允许读取 diagrams/ 目录内的 HTML
      const root = path.join(dir, 'diagrams');
      const file = path.resolve(dir, '.' + decodeURIComponent(p));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return json(res, 404, { error: 'not found' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'GET' && p === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (req.method === 'GET' && p === '/api/state') return json(res, 200, snapshot());
    if (req.method === 'GET' && p === '/api/settings') return json(res, 200, settings);
    if (req.method === 'GET' && p === '/api/spec') return json(res, 200, await getSpec(url.searchParams.get('urn') ?? ''));
    if (req.method === 'GET' && p.startsWith('/api/pending/')) {
      const id = p.split('/')[3];
      const wait = Math.min(Number(url.searchParams.get('wait')) || 0, 600);
      const t0 = Date.now();
      let item = state.pending.find((x) => x.id === id);
      while (item && ['pending', 'queued', 'running'].includes(item.status) && Date.now() - t0 < wait * 1000) {
        await new Promise((r) => setTimeout(r, 500));
        item = state.pending.find((x) => x.id === id);
      }
      return item ? json(res, 200, item) : json(res, 404, { error: 'not found' });
    }

    if (req.method !== 'POST') return json(res, 404, { error: 'not found' });
    // 浏览器跨站请求无法在不预检的情况下发送 application/json，借此阻止 CSRF
    if (!String(req.headers['content-type']).startsWith('application/json')) return json(res, 415, { error: 'content-type must be application/json' });
    const body = await readBody(req);

    if (p === '/api/login') {
      const code = String(body.passcode ?? '').trim();
      if (!/^\d{4,8}$/.test(code)) return json(res, 400, { error: '登录码格式不对' });
      const e = addLog({ kind: 'system', title: '正在与网关建立加密连接', status: 'running' });
      try {
        await gw.connect(code);
        state.connected = true;
        updateLog(e, { status: 'ok', title: '已建立加密连接' });
        pushState();
        await refreshAll();
        return json(res, 200, { ok: true });
      } catch (err) {
        updateLog(e, { status: 'error', error: err.message });
        return json(res, 400, { error: err.message });
      }
    }
    if (p === '/api/diagram') {
      const kind = body.kind === 'pending' ? 'pending' : 'rule';
      return json(res, 200, await makeDiagram(kind, String(body.id ?? ''), String(body.preset ?? 'classic')));
    }
    if (p === '/api/refresh') { await refreshAll(); return json(res, 200, { ok: true }); }
    if (p === '/api/note') {
      const from = String(body.from ?? 'AI').slice(0, 20) || 'AI';
      addLog({ kind: 'note', title: String(body.text ?? '').slice(0, 4000), level: body.level, from });
      return json(res, 200, { ok: true });
    }
    if (p === '/api/focus') {
      state.focus = body.kind && body.id ? { kind: body.kind, id: String(body.id) } : null;
      pushState();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/call') {
      const method = String(body.method ?? '');
      if (!/^\w+$/.test(method)) return json(res, 400, { error: 'invalid method' });
      if (method.startsWith('get')) {
        return json(res, 200, { result: await gwCall(method, body.params ?? {}, { title: body.title }) });
      }
      const [item] = await createPendingMany([{ method, params: body.params ?? {}, title: body.title, note: body.note }]);
      return json(res, 202, { pending: item, approvalMode: settings.approvalMode });
    }
    // 一次提交多项写操作，例如同时新建多条规则
    if (p === '/api/batch') {
      const items = (body.items ?? []).map((it) => ({ method: String(it.method ?? 'setGraph'), params: it.params ?? {}, title: it.title, note: it.note }));
      const list = await createPendingMany(items, body.title);
      return json(res, 202, { pending: list, batchId: list[0]?.batchId, approvalMode: settings.approvalMode });
    }
    if (p === '/api/settings') {
      saveSettings(body);
      return json(res, 200, settings);
    }
    if (p === '/api/pending/approve-all' || p === '/api/pending/reject-all') {
      const ids = Array.isArray(body.ids) ? body.ids.map(String)
        : state.pending.filter((x) => x.status === 'pending' && (!body.batchId || x.batchId === body.batchId)
          && (p.endsWith('reject-all') || x.method !== 'setGraph' || x.validation?.ok)).map((x) => x.id);
      if (p.endsWith('approve-all')) await approveMany(ids, 'user'); else rejectMany(ids);
      return json(res, 200, { pending: ids.map((id) => state.pending.find((x) => x.id === id)) });
    }
    const m = p.match(/^\/api\/pending\/(\w+)\/(approve|reject)$/);
    if (m) {
      if (m[2] === 'approve') await approveMany([m[1]], 'user'); else rejectMany([m[1]]);
      return json(res, 200, state.pending.find((x) => x.id === m[1]));
    }
    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
});

server.on('error', async (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用。可能已有一个控制台在运行（直接打开 http://127.0.0.1:${port}），或用 --port 换一个端口。`);
  } else {
    console.error('控制台启动失败：', e.message);
  }
  await gw.close();
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`控制台已启动：http://127.0.0.1:${port}`);
  addLog({ kind: 'system', title: "控制台已启动，请输入登录码连接网关。" });
});

const stop = async () => { await gw.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
