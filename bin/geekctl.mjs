#!/usr/bin/env node
// 控制台命令行客户端：任何能执行 shell 命令的 AI 或脚本都可以用它操作控制台。
// 只能读取，或提交「待确认」的写操作；真正写入网关必须由用户在网页上批准。
//
// 环境变量 GEEK_URL 指定控制台地址，默认 http://127.0.0.1:8787
import fs from 'node:fs';

const BASE = (process.env.GEEK_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const FROM = process.env.GEEK_FROM || 'AI';

const HELP = `用法：geekctl <命令> [参数]

查看
  status                      连接状态、规则数、设备数、待确认数
  devices [关键词]             设备列表（did、房间、名称、型号、在线）
  rules                       规则列表
  rule <id>                   输出一条规则的完整 JSON（{id, nodes, cfg}）
  spec <did|urn>              设备能力：属性/事件/动作的 siid、piid、中文名、取值
  pending                     待确认操作列表
  settings                    当前批准方式（manual 人工 / auto 自动）
  call <方法> [JSON]           调用以 get 开头的只读接口，例如 call getVarList '{}'

向用户展示
  note <文字>                 在网页「操作记录」里显示一条说明（发送者取 GEEK_FROM）
  focus rule|pending <id>     让网页画布切换到某条规则或草稿

修改（提交后等待用户在网页上批准）
  propose <文件|-> [标题]      提交一条规则 JSON（{id, nodes, cfg}），新建或覆盖同 id 规则
                              新建时可省略 id 和 cfg，改写 {name, nodes}，由控制台分配 id
  propose-batch <文件...>      一次提交多条规则；也可传一个 JSON 数组文件
                              整批先全部校验，有一条格式错误则整批不提交
  delete <id> [标题]           提交删除规则
  enable <id> / disable <id>   提交启用 / 停用规则
  wait <待确认id...> [--timeout 秒]  等待处理完成，输出每项最终状态（done / rejected / failed）
                              自动批准模式下通常几秒内返回 done

其他
  diagram rule|pending <id> [风格]   生成可分享的流程图，输出网址
`;

async function req(method, path, body) {
  let r;
  try {
    r = await fetch(BASE + path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error(`无法连接控制台 ${BASE}：${e.cause?.code ?? e.message}。请确认已运行 node server.mjs <网关IP>`);
  }
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok && r.status !== 202) throw new Error(data?.error ?? `HTTP ${r.status}`);
  return data;
}
const state = () => req('GET', '/api/state');
const out = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));

const brief = (p) => ({ pendingId: p.id, ruleId: p.params?.id, status: p.status, title: p.title, validation: p.validation, diff: p.diff });
const hint = (mode, ids) => console.error(mode === 'auto'
  ? `已提交（自动批准模式，校验通过会直接写入）。用 geekctl wait ${ids.join(' ')} 确认结果。`
  : `已提交，等待用户在网页上批准。可用 geekctl wait ${ids.join(' ')} 等待结果。`);

async function submit(method, params, title) {
  const r = await req('POST', '/api/call', { method, params, title });
  out(brief(r.pending));
  hint(r.approvalMode, [r.pending.id]);
}
const readJson = (file) => JSON.parse(file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(file, 'utf8'));

async function findRule(id) {
  const s = await state();
  const g = s.graphs[id];
  if (!g) throw new Error(`没有 id 为 ${id} 的规则`);
  return g;
}

const cmds = {
  async status() {
    const s = await state();
    out({
      connected: s.connected,
      rules: s.rules.length,
      devices: Object.keys(s.devices).length,
      pending: s.pending.filter((p) => p.status === 'pending').length,
      diagramAvailable: s.diagramAvailable,
    });
  },
  async devices(...q) {
    const s = await state();
    const kw = q.join(' ').toLowerCase();
    for (const [did, d] of Object.entries(s.devices)) {
      const line = `${did}\t${d.roomName ?? ''}\t${d.name ?? ''}\t${d.model ?? ''}\t${d.online ? '在线' : '离线'}`;
      if (!kw || line.toLowerCase().includes(kw)) console.log(line);
    }
  },
  async rules() {
    const s = await state();
    for (const r of s.rules) console.log(`${r.id}\t${r.enable ? '启用' : '停用'}\t${s.graphs[r.id]?.nodes.length ?? 0} 个节点\t${r.userData?.name ?? ''}`);
  },
  async rule(id) { out(await findRule(id)); },
  async spec(key) {
    if (!key) throw new Error('用法：spec <did|urn>');
    let urn = key;
    if (!key.startsWith('urn:')) {
      const d = (await state()).devices[key];
      if (!d) throw new Error(`没有 did 为 ${key} 的设备`);
      urn = d.urn;
    }
    const sp = await req('GET', '/api/spec?urn=' + encodeURIComponent(urn));
    out({ urn, ...sp });
  },
  async pending() {
    const s = await state();
    for (const p of s.pending) console.log(`${p.id}\t${p.status}\t${p.method}\t${p.title}`);
  },
  async call(method, json) {
    if (!method?.startsWith('get')) throw new Error('call 只允许 get 开头的只读接口；写操作请用 propose/delete/enable/disable');
    out((await req('POST', '/api/call', { method, params: json ? JSON.parse(json) : {} })).result);
  },
  async note(...words) {
    if (!words.length) throw new Error('用法：note <文字>');
    await req('POST', '/api/note', { text: words.join(' '), from: FROM });
  },
  async focus(kind, id) {
    if (!['rule', 'pending'].includes(kind) || !id) throw new Error('用法：focus rule|pending <id>');
    await req('POST', '/api/focus', { kind, id });
  },
  async propose(file, ...title) {
    if (!file) throw new Error('用法：propose <文件|-> [标题]');
    const rule = readJson(file);
    if (Array.isArray(rule)) throw new Error('文件是数组，请用 propose-batch');
    await submit('setGraph', rule, title.join(' ') || undefined);
  },
  async 'propose-batch'(...files) {
    if (!files.length) throw new Error('用法：propose-batch <文件...>');
    const rules = files.flatMap((f) => { const j = readJson(f); return Array.isArray(j) ? j : [j]; });
    const r = await req('POST', '/api/batch', { items: rules.map((params) => ({ method: 'setGraph', params })) });
    out({ batchId: r.batchId, items: r.pending.map(brief) });
    hint(r.approvalMode, r.pending.map((p) => p.id));
  },
  async settings() { out(await req('GET', '/api/settings')); },
  async delete(id, ...title) {
    const g = await findRule(id);
    await submit('deleteGraph', { id }, title.join(' ') || `删除「${g.cfg.userData?.name ?? id}」`);
  },
  async enable(id) { const g = await findRule(id); await submit('changeGraphConfig', { ...g.cfg, enable: true }, `启用「${g.cfg.userData?.name ?? id}」`); },
  async disable(id) { const g = await findRule(id); await submit('changeGraphConfig', { ...g.cfg, enable: false }, `停用「${g.cfg.userData?.name ?? id}」`); },
  async wait(...argv) {
    let sec = 300;
    const ids = [];
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === '--timeout') sec = Number(argv[++i]);
      else ids.push(argv[i]);
    }
    // 兼容旧写法 wait <id> <秒>：最后一个参数不是已有的待确认 id 时当作秒数
    if (ids.length >= 2 && !argv.includes('--timeout')) {
      const known = new Set((await state()).pending.map((x) => x.id));
      if (!known.has(ids[ids.length - 1])) sec = Number(ids.pop());
    }
    if (!ids.length) throw new Error('用法：wait <待确认id...> [--timeout 秒]');
    const deadline = Date.now() + sec * 1000;
    const results = [];
    for (const id of ids) {
      let p;
      do {
        const left = Math.min(60, Math.max(1, Math.ceil((deadline - Date.now()) / 1000)));
        p = await req('GET', `/api/pending/${encodeURIComponent(id)}?wait=${left}`);
      } while (['pending', 'queued', 'running'].includes(p.status) && Date.now() < deadline);
      results.push({ pendingId: p.id, ruleId: p.params?.id, status: p.status, approvedBy: p.approvedBy, error: p.error });
    }
    out(results.length === 1 ? results[0] : results);
    if (results.some((r) => r.status !== 'done')) process.exitCode = 3;
  },
  async diagram(kind, id, preset) {
    if (!['rule', 'pending'].includes(kind) || !id) throw new Error('用法：diagram rule|pending <id> [风格]');
    const r = await req('POST', '/api/diagram', { kind, id, preset });
    out(BASE + r.url);
  },
};

const [cmd, ...args] = process.argv.slice(2);
if (!cmd || cmd === 'help' || cmd === '--help' || !cmds[cmd]) {
  console.log(HELP);
  process.exit(cmd && !['help', '--help'].includes(cmd) ? 1 : 0);
}
try {
  await cmds[cmd](...args);
} catch (e) {
  console.error('错误：' + e.message);
  process.exit(1);
}
