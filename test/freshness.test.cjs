'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const {
  QUOTA_TTL_MS, isBalance, quotaFailure, quotaDeadline, quotaExpired, quotaDisplay,
} = require('../src/expanded.cjs');

const read = name => readFileSync(join(__dirname, '../src', name), 'utf8');
const T0 = Date.UTC(2026, 11, 26, 12, 0, 0);
const balance = [{ label: 'qmp.balance', value: '¥12.34' }];
const ready = (meters = balance, updatedAt = T0) => ({ status: 'ready', updatedAt, meters });

test('balance color follows semantics, not position or channel', () => {
  for (const key of ['balance','bonus','relayBalance','relayBalanceUnits']) assert.equal(isBalance('qmp.'+key),true);
  for (const key of ['relayUsed','keyUsed','keyUsedUnits','weekly']) assert.equal(isBalance('qmp.'+key),false);
  assert.match(read('expanded.css'),/\.dsh-qmp-meter \.dsh-qmp-balance \{ color: var\(--qmp-accent\)/);
});

test('fresh balance expires exactly five minutes after its local update time', () => {
  assert.equal(QUOTA_TTL_MS, 5 * 60 * 1000);
  const data = ready();
  assert.equal(quotaDeadline(data), T0 + 300000);
  assert.equal(quotaExpired(data, T0), false);
  assert.equal(quotaExpired(data, T0 + 299999), false);
  assert.equal(quotaExpired(data, T0 + 300000), true);
  assert.equal(quotaExpired(data, T0 + 300001), true);
});

test('any future Go reset expires at the earliest reset; past or distant resets keep the five-minute window', () => {
  const go = ready([
    { label: 'qmp.monthly', value: '80%', percent: 80, reset: T0 + 120000 },
    { label: 'qmp.weekly', value: '70%', percent: 70, reset: T0 + 60000 },
    { label: 'qmp.rolling', value: '60%', percent: 60, reset: T0 - 1 },
  ]);
  assert.equal(quotaDeadline(go), T0 + 60000);
  assert.equal(quotaExpired(go, T0 + 59999), false);
  assert.equal(quotaExpired(go, T0 + 60000), true);

  assert.equal(quotaDeadline(ready([{ reset: T0 }])), T0 + QUOTA_TTL_MS);
  assert.equal(quotaDeadline(ready([{ reset: T0 - 1000 }, { reset: NaN }, { reset: '2026-12-26T12:01:00Z' }])), T0 + QUOTA_TTL_MS);
  assert.equal(quotaDeadline(ready([{ reset: T0 + QUOTA_TTL_MS + 1 }])), T0 + QUOTA_TTL_MS);
});

test('successful data exposes only meters until expiry, then no stale numbers', () => {
  const data = ready();
  assert.deepEqual(quotaDisplay(data, T0), {
    kind: 'meters', meters: balance,
  });

  const expired = quotaDisplay(data, T0 + QUOTA_TTL_MS);
  assert.deepEqual(expired, { kind: 'expired', text: 'qmp.expired' });
  assert.ok(!('meters' in expired));
  assert.ok(!JSON.stringify(expired).includes('12.34'));

  const go = ready([{ label: 'qmp.rolling', value: '60%', percent: 60, reset: T0 + 30000 }]);
  assert.equal(quotaDisplay(go, T0 + 29999).kind, 'meters');
  assert.deepEqual(quotaDisplay(go, T0 + 30000), { kind: 'expired', text: 'qmp.expired' });

  const untimed = { status: 'ready', meters: balance };
  assert.deepEqual(quotaDisplay(untimed, T0), { kind: 'expired', text: 'qmp.expired' });
});

test('idle, checking and empty results are status messages rather than balance numbers', () => {
  assert.deepEqual(quotaDisplay(null, T0), { kind: 'idle' });
  assert.deepEqual(quotaDisplay({ status: 'checking' }, T0), { kind: 'message', text: 'qmp.checking' });
  assert.deepEqual(quotaDisplay({ status: 'unavailable', meters: [] }, T0), { kind: 'message', text: 'qmp.unavailable' });
});

test('DeepSeek failures keep only the specific status and never the previous balance', () => {
  const cases = [
    ['account metadata', 'accountMetadata'],
    ['account transport', 'accountTransport'],
    ['account denied', 'accountDenied'],
    ['account balance failed', 'accountFailed'],
    ['account balance protocol', 'accountProtocol'],
  ];
  for (const [message, status] of cases) {
    const failed = quotaFailure(new Error(message));
    assert.deepEqual(failed, { status });
    assert.deepEqual(quotaDisplay(failed, T0), { kind: 'message', text: 'qmp.' + status });
    assert.ok(!('meters' in failed));
  }
  assert.deepEqual(quotaFailure(new Error('private upstream detail')), { status: 'accountService' });
  assert.deepEqual(quotaFailure(undefined), { status: 'accountService' });
});

test('freshness and every quota status have copy in both view locales; cached balance copy is retired', () => {
  const locales = JSON.parse(read('view-locales.json'));
  assert.deepEqual(Object.keys(locales.zh).sort(), Object.keys(locales.en).sort());
  const statuses = ['checking', 'failed', 'denied', 'unconfigured', 'goConfigFailed', 'customEndpoint',
    'accountMetadata', 'accountTransport', 'accountDenied', 'accountFailed', 'accountProtocol',
    'accountService', 'unavailable'];
  for (const lang of ['zh', 'en']) {
    for (const key of ['updated','refresh','effortHint','modelCount']) assert.equal(locales[lang]['qmp.'+key],undefined);
    assert.ok(locales[lang]['qmp.expired']);
    assert.equal(locales[lang]['qmp.cached'], undefined);
    for (const status of statuses) assert.ok(locales[lang]['qmp.' + status], lang + ' qmp.' + status);
  }
  assert.deepEqual(['balance','relayBalance','relayUsed','keyUsed'].map(k=>locales.zh['qmp.'+k]),['余额','余额','已用','此密钥已用']);
  assert.match(locales.zh['qmp.expired'], /已过期/);
  assert.match(locales.zh['qmp.expired'], /重新打开/);
});

test('Quota timer and wake listeners only update the view, are cleaned up, and no cached balance is read', () => {
  const source = read('expanded.cjs');
  const quota = source.slice(source.indexOf('function Quota('), source.indexOf('function ChannelSection('));
  assert.doesNotMatch(quota, /readQuota\(provider,\s*true\)/);
  assert.doesNotMatch(quota, /qmp\.cached/);
  assert.doesNotMatch(source, /setInterval/);
  assert.match(source, /account \? quotaFailure\(error\)/);
  assert.match(quota, /useEffect\(\(\) => \{/);
  assert.match(quota, /setTimeout\(check, Math\.max\(0, deadline - Date\.now\(\)\)\)/);
  assert.match(quota, /clearTimeout\(timer\)/);
  for (const event of ['visibilitychange', 'focus', 'pageshow']) {
    assert.match(quota, new RegExp("addEventListener\\('" + event + "', check\\)"));
    assert.match(quota, new RegExp("removeEventListener\\('" + event + "', check\\)"));
  }
  assert.doesNotMatch(quota,/onClick:|qmp\.updated|qmp\.refresh/);
  assert.doesNotMatch(read('view.cjs'),/dsh-qmp-channel-count|g\.models\.length/);
  assert.doesNotMatch(source,/qmp\.effortHint/);
});

test('only WideBody starts automatic queries and uses the full channel list', () => {
  const view=read('view.cjs'), source=read('expanded.cjs');
  assert.match(view,/searchOpen \? h\('section'[\s\S]*h\(wide \? WideBody : React.Fragment, wide \? \{ channels, readQuota: props.readQuota/);
  assert.match(source.slice(source.indexOf('function WideBody(')),/useEffect\(\(\) => \{ batch.sync\(channels\);/);
  assert.equal(source.match(/batch\.sync\(/g).length,1);
  assert.doesNotMatch(view,/fetch\(|readQuota\(/);
});

test('one query per provider per wide opening, including late arrivals and independent errors', async () => {
  const {createQuotaBatch}=require('../src/expanded.cjs');
  const calls=[], results=new Map();
  const open=()=>createQuotaBatch(async id=>{calls.push(id);throw Error('account transport')},(id,data)=>results.set(id,data),async(url,opts)=>{
    calls.push(opts.body ?? 'go');
    return opts.body==='missing'?new Response(null,{status:404}):Response.json({status:'ready',meters:balance});
  });
  const channels=['a','opencode-go','deepseek-account','a','missing'].map(id=>({id}));
  const batch=open();assert.deepEqual(calls,[]);
  batch.sync([]);batch.sync(channels);batch.sync(channels.slice(0,1));batch.sync([...channels,{id:'b'}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['a','go','deepseek-account','missing','b']);
  assert.equal(results.get('a').status,'ready');assert.equal(results.get('missing').status,'noQuota');
  assert.equal(results.get('deepseek-account').status,'accountTransport');
  batch.sync(channels);assert.equal(calls.length,5);
  assert.equal(batch.refresh,undefined);
  open().sync(channels);await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,9);
});
