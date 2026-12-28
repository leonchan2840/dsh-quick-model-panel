'use strict';

function relayMeters(data, status) {
  if (data?.object !== 'token_usage') return [];
  const meters = [];
  function amount(label, value) {
    if (!Number.isSafeInteger(value)) return;
    const usd = status.quota_display_type === 'USD' && Number.isFinite(status.quota_per_unit) && status.quota_per_unit > 0;
    const text = usd ? (value / status.quota_per_unit).toLocaleString('en-US', {
      style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2,
    }) : String(value);
    meters.push({ label: 'qmp.' + label + (usd ? '' : 'Units'), value: text });
  }
  amount('relayBalance', data.user_quota?.total_available);
  amount('relayUsed', data.user_quota?.total_used);
  amount('keyUsed', data.total_used);
  return meters;
}

async function queryRelay(ctx, provider, request = fetch) {
  const empty = { status: 'noQuota' };
  if (typeof provider !== 'string' || !provider) return empty;
  try {
    const route = ctx.llm?.listConfigurableProviders?.().find(p => p.provider === provider);
    if (!route) return empty;
    let profile = ctx.get('settings')?.describe({ redactSecrets: true }).find(n => n.ns === route.settingsNs)?.value;
    for (const field of route.settingsPath) profile = profile?.[field];
    const base = profile?.baseURL ?? profile?.baseUrl;
    if (!base || !profile.apiKeyEnv) return empty;
    const url = new URL(base);
    // 不猜测多租户子路径，不把密钥送到另一个站点或转发地址。
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^\/(v1\/?)?$/.test(url.pathname)) return empty;
    const options = { redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' };
    const site = await request(url.origin + '/api/status', options);
    if (!site.ok) return empty;
    const { success, data: status } = await site.json();
    if (success !== true || !Number.isSafeInteger(status?.quota_per_unit) || status.quota_per_unit <= 0) return empty;
    const key = (await ctx.get('credentials')?.resolve(profile.apiKeyEnv))?.value?.trim();
    if (!key) return empty;
    const res = await request(url.origin + '/api/usage/token/', { ...options, headers: { Authorization: 'Bearer ' + key } });
    if (!res.ok) return empty;
    const body = await res.json();
    if (body.success === false || body.code === false) return empty;
    const meters = relayMeters(body.data, status);
    return meters.length ? { status: 'ready', meters } : empty;
  } catch { return empty; }
}

function registerRelayUsage(ctx) {
  const routes = ctx.get('connection')?.fetch;
  if (typeof routes?.register !== 'function') return;
  ctx.effect(() => routes.register({ path: '/api/quick-model-panel/relay-usage', methods: ['POST'], requestBody: 'buffered',
    fetch: async req => Response.json(await queryRelay(ctx, await req.text()), { headers: { 'Cache-Control': 'no-store' } }),
  }));
}
module.exports = { relayMeters, queryRelay, registerRelayUsage };
