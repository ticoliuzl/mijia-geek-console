// 网关连接模块：在后台 Chrome 中加载极客版网页，复用网页自带的加密连接类调用网关接口。
import { chromium } from 'playwright';

// 连接类以 "#he(){...%4294967295,e}}" 结尾，在其后插入暴露代码。
const CLASS_START = 'static DATA_TYPE={PROTOCOL_LIST:1';
const CLASS_END_RE = /#he\(\)\{let (\w)=this\.#(\w+);return this\.#\2=\(this\.#\2\+1\)%4294967295,\1\}\}/;
// 规则校验器对象，形如 "Dr={checkWebRule(e){"
const VALIDATOR_RE = /(\w+)=\{checkWebRule\(/;

export function patchGatewayJs(src) {
  const start = src.indexOf(CLASS_START);
  if (start < 0) throw new Error('未找到连接类，网关网页可能已更新');
  const cls = src.slice(0, start).match(/class (\w+)\{$/)?.[1];
  if (!cls) throw new Error('无法识别连接类名');
  const m = src.slice(start).match(CLASS_END_RE);
  if (!m) throw new Error('未找到连接类结尾，网关网页可能已更新');
  const endIdx = start + m.index + m[0].length;
  const validator = src.match(VALIDATOR_RE)?.[1];
  // 校验器定义在后面，用函数延迟取值，避免初始化顺序问题
  const expose = `;window.__Rr=${cls};` + (validator ? `window.__getValidator=()=>${validator};` : '');
  return src.slice(0, endIdx) + expose + src.slice(endIdx);
}

export async function openGateway(ip, { show = false, onClose = () => {} } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', headless: !show });
  const context = await browser.newContext();
  const page = await context.newPage();
  let connected = false;

  await page.exposeFunction('__notifyLinkClose', () => {
    if (connected) { connected = false; onClose(); }
  });

  await page.route(/\/gateway\/gateway\.[\w]+\.js/, async (route) => {
    try {
      const resp = await route.fetch();
      const body = patchGatewayJs(await resp.text());
      await route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-type': 'application/javascript' } });
    } catch (e) {
      console.error('修改网关脚本失败：', e.message);
      await route.continue();
    }
  });

  async function load() {
    await page.goto(`http://${ip}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(() => !!window.__Rr, null, { timeout: 20000 });
  }
  await load();

  return {
    get connected() { return connected; },

    async connect(passcode) {
      if (connected) return;
      // 每次连接前重新加载页面，保证状态干净
      await load();
      await page.evaluate((code) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('连接超时')), 20000);
        const link = new window.__Rr({ protocols: ['passcode'], location: window.location });
        link.onRequestPasscode = () => link.setPasscode(code);
        link.onSecureSessionEstablish = () => { clearTimeout(timer); window.__link = link; resolve(true); };
        link.onSecureSessionError = () => { clearTimeout(timer); reject(new Error('登录码错误或已过期')); };
        link.onClose = () => window.__notifyLinkClose();
      }), passcode);
      connected = true;
    },

    async call(method, params = {}, timeout = 10000) {
      if (!connected) throw new Error('未连接网关');
      return page.evaluate(([m, p, t]) => window.__link.callAPI(m, p, t).catch((e) => {
        throw new Error(`${e?.message ?? e}${e?.code !== undefined ? ` (code ${e.code})` : ''}`);
      }), [method, params, timeout]);
    },

    // 用网页自带的校验器检查规则，返回 { ok, error }；校验器不可用时 ok 为 null
    async validate(rule) {
      return page.evaluate((r) => {
        let v;
        try { v = window.__getValidator?.(); } catch { v = undefined; }
        if (!v) return { ok: null, error: '校验器不可用' };
        try { v.checkWebRule(r); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
      }, rule);
    },

    async close() { try { await browser.close(); } catch {} },
  };
}
