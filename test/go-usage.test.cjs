'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { goMeters, readUsage, registerGoUsage, queryGo } = require('../src/go-usage.cjs');

test('Go only resolves its own saved route and never substitutes another account for a missing reference', async () => {
  const profile = {apiKeyEnv:'GO_TEST_REF'}, calls = [];
  const services = {
    settings: { describe: ({redactSecrets}) => redactSecrets && [{ ns:'pi', value:{providers:{'opencode-go':profile}} }] },
    credentials: { resolve: async ref => { calls.push(ref); return ref === 'GO_TEST_REF' ? {value:' fixture '} : undefined; } },
  };
  const ctx = { get: name => services[name], llm:{listConfigurableProviders: () => [{provider:'opencode'},
    { provider:'opencode-go',settingsNs:'pi',settingsPath:['providers','opencode-go'] }] } };
  const request = async (_, options) => { calls.push(options.headers.Authorization); return Response.json({usage:{rolling:{percent:5}}}); };
  const env = { OPENCODE_GO_API_KEY:profile.apiKeyEnv };
  assert.equal((await queryGo(ctx,request,env)).status,'ready');
  profile.apiKeyEnv = 'MISSING';
  assert.equal((await queryGo(ctx,request,env)).status,'unconfigured');
  profile.baseUrl = 'https://example.org';
  assert.equal((await queryGo(ctx,request,env)).status,'customEndpoint');
  assert.deepEqual(calls,['GO_TEST_REF','Bearer fixture','MISSING']);
});

test('Go usage converts consumed to remaining without inventing missing periods', () => {
  const resetsAt = '2026-12-01T00:00:00.000Z';
  const rows = goMeters({ usage: { rolling: { percent: 30 }, weekly: { percent: 100 }, monthly: { percent: 0, resetsAt } } });
  assert.deepEqual(rows.map(m => [m.label,m.value]), [['qmp.monthly','100%'],['qmp.weekly','0%'],['qmp.rolling','70%']]);
  assert.equal(rows[0].reset, Date.parse(resetsAt));
  assert.deepEqual(goMeters({ usage: { weekly: { percent: -1 }, rolling: { percent: '30' } } }), []);
});
test('Go request uses only the fixed endpoint and returns no raw upstream data', async () => {
  let count = 0;
  const request = async (url, opts) => {
    count++; assert.equal(url, 'https://opencode.ai/inference/go/v1/usage');
    assert.equal(opts.redirect, 'error'); assert.equal(opts.headers.Authorization, 'Bearer fixture');
    return Response.json({ unrelated: 'ignored', usage: { weekly: { percent: 40 } } });
  };
  assert.deepEqual(await readUsage('', request), { status: 'unconfigured' }); assert.equal(count, 0);
  assert.deepEqual(await readUsage('fixture', request), { status: 'ready', meters: [{ label: 'qmp.weekly', percent: 60, value: '60%' }] });
  for (const status of [401,403,500]) assert.deepEqual(await readUsage('fixture', async () => new Response('private', { status })), { status: status === 500 ? 'failed' : 'denied' });
  assert.deepEqual(await readUsage('fixture', async () => { throw Error('private'); }), { status: 'failed' });
});
test('Go route remains optional on older hosts and uses the same path as expanded view', () => {
  registerGoUsage({ get: () => undefined });
  let route;
  registerGoUsage({ get: key => key === 'connection' && { fetch: { register: value => { route = value; } } } });
  assert.deepEqual(route.methods, ['POST']);
  assert.ok(require('node:fs').readFileSync(require.resolve('../src/expanded.cjs'),'utf8').includes(route.path));
});
