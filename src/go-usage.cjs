'use strict';

// 只向所有者返回用量摘要，页面不能指定请求目标或读取渠道凭据。
function goMeters(data) {
  const meters = [];
  for (const period of ['monthly', 'weekly', 'rolling']) {
    const item = data?.usage?.[period];
    if (!Number.isInteger(item?.percent) || item.percent < 0 || item.percent > 100) continue;
    const percent = 100 - item.percent;
    const reset = typeof item.resetsAt === 'string' ? Date.parse(item.resetsAt) : NaN;
    meters.push({ label: 'qmp.' + period, value: percent + '%', percent,
      ...(Number.isFinite(reset) ? { reset } : {}) });
  }
  return meters;
}

async function readUsage(key, request = fetch) {
  if (!key) return { status: 'unconfigured' };
  try {
    const res = await request('https://opencode.ai/inference/go/v1/usage', {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { status: [401, 403].includes(res.status) ? 'denied' : 'failed' };
    const meters = goMeters(await res.json());
    if (meters.length) return { status: 'ready', meters };
  } catch { /* 网络错误不向客户端回显请求或异常。 */ }
  return { status: 'failed' };
}

async function queryGo(ctx, request, env = process.env) {
  try {
    const route = ctx.llm?.listConfigurableProviders?.().find(p => p.provider === 'opencode-go');
    const settings = ctx.get('settings');
    if (route && settings) {
      let profile = settings.describe({ redactSecrets: true }).find(n => n.ns === route.settingsNs)?.value;
      for (const field of route.settingsPath) profile = profile?.[field];
      // 不把指向第三方代理的渠道密钥发送给官方用量接口。
      const base = profile?.baseURL ?? profile?.baseUrl;
      if (base && new URL(base).origin !== 'https://opencode.ai') return { status: 'customEndpoint' };
      const ref = profile?.apiKeyEnv;
      if (ref) {
        const credentials = ctx.get('credentials');
        const key = credentials ? (await credentials.resolve(ref))?.value : env[ref];
        return readUsage(key?.trim(), request);
      }
    }
    return readUsage(env.OPENCODE_GO_API_KEY?.trim(), request);
  } catch { return { status: 'goConfigFailed' }; }
}

function registerGoUsage(ctx) {
  const routes = ctx.get('connection')?.fetch;
  if (typeof routes?.register !== 'function') return;
  routes.register({ path: '/api/quick-model-panel/go-usage', methods: ['POST'], requestBody: 'buffered',
    fetch: async () => Response.json(await queryGo(ctx),
      { headers: { 'Cache-Control': 'no-store' } }) });
}
module.exports = { goMeters, readUsage, registerGoUsage, queryGo };
