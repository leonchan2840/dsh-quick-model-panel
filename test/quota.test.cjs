'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createQuotaReader } = require('../src/quota.cjs');
const VERSION = '0.3.0-rc.5';

function setup({ value, result, active = 'zh-CN', patch = {} } = {}) {
  const calls = { get: [], metadata: [], balance: [] };
  const ready = value === undefined ? { status: 'ready', value: [], bonusWallets: [] } : value;
  const services = {
    remote: { account: { async getBalance(meta) {
      calls.balance.push(meta);
      return result === undefined ? { ok: true, value: ready } : result;
    } } },
    accountUi: { clientMetadata(locale) {
      calls.metadata.push(locale);
      return { version: VERSION, locale, timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 };
    } },
    locale: { getSnapshot: () => ({ active }) },
    ...patch,
  };
  return { ctx: { get(name) { calls.get.push(name); return services[name]; } }, calls };
}

test('reads only the official account provider through public host services', async () => {
  const h = setup({ value: {
    status: 'ready',
    value: [{ currency: 'CNY', balance: '12.34' }, { currency: 'USD', balance: '0.50' }],
    bonusWallets: [
      { currency: 'CNY', balance: '8.00' }, { currency: 'USD', balance: '0.00' },
      { currency: 'CNY', balance: '-1.00' },
    ],
  } });
  const reader = createQuotaReader(h.ctx);
  assert.deepEqual(h.calls.get, []);
  const pending = reader('deepseek-account');
  assert.equal(typeof pending.then, 'function');
  const rows = await pending;
  assert.deepEqual(rows, [
    { label: 'qmp.balance', value: '¥12.34' },
    { label: 'qmp.balance', value: '$0.50' },
    { label: 'qmp.bonus', value: '¥8.00' },
  ]);
  assert.deepEqual(rows.map(row => Object.keys(row)), [['label', 'value'], ['label', 'value'], ['label', 'value']]);
  assert.deepEqual(h.calls.get, ['accountUi', 'locale', 'remote.account', 'remote']);
  assert.deepEqual(h.calls.metadata, ['zh-CN']);
  assert.deepEqual(h.calls.balance, [{
    version: VERSION, locale: 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }]);
});

test('returns empty for other providers and unavailable public interfaces without calling balance', async () => {
  const unrelated = setup();
  const reader = createQuotaReader(unrelated.ctx);
  for (const providerId of ['opencode-go', 'deepseek-official', 'custom', '', undefined]) {
    assert.deepEqual(await reader(providerId), []);
  }
  assert.deepEqual(unrelated.calls.get, []);
  for (const ctx of [null, undefined, {}]) assert.deepEqual(await createQuotaReader(ctx)('deepseek-account'), []);

  for (const patch of [
    { remote: undefined }, { accountUi: undefined }, { locale: undefined },
    { remote: {} }, { remote: { account: {} } },
    { locale: { getSnapshot: () => ({}) } },
  ]) {
    const h = setup({ patch });
    assert.deepEqual(await createQuotaReader(h.ctx)('deepseek-account'), []);
    assert.equal(h.calls.metadata.length, 0);
    assert.equal(h.calls.balance.length, 0);
  }
});

test('formats balances with the official two-decimal and sub-cent rules', async () => {
  const cases = [
    ['0', '¥0.00'], ['-0.00', '¥0.00'], ['0E-16', '¥0.00'],
    ['0.001', '<¥0.01'], ['0.009999', '<¥0.01'], ['.009', '<¥0.01'],
    ['0.01', '¥0.01'], ['0.0100', '¥0.01'], ['.5', '¥0.50'], ['12.3', '¥12.30'], ['00012.3400', '¥12.34'],
    ['1.239', '¥1.23'], ['1.235', '¥1.23'], ['1234.567', '¥1,234.56'], ['1234567.895', '¥1,234,567.89'],
    ['1e3', '¥1,000.00'], ['1.5e-2', '¥0.01'], ['5e-3', '<¥0.01'], ['1e-2', '¥0.01'],
    ['-0.009', '-¥0.01'], ['-0.01', '-¥0.01'], ['-0.0100', '-¥0.01'], ['-0.019', '-¥0.02'],
    ['-1.239', '-¥1.24'], ['-1.234', '-¥1.23'], ['-1234.5', '-¥1,234.50'],
    ['-1.5e-2', '-¥0.02'], ['-5e-3', '-¥0.01'], ['-1000', '-¥1,000.00'],
  ];
  const h = setup({ value: {
    status: 'ready',
    value: cases.map(([balance]) => ({ currency: 'CNY', balance })),
    bonusWallets: [],
  } });
  const rows = await createQuotaReader(h.ctx)('deepseek-account');
  assert.deepEqual(rows, cases.map(([, expected]) => ({ label: 'qmp.balance', value: expected })));
});

test('formats USD and shows only positive bonus wallets in host order', async () => {
  const h = setup({ value: {
    status: 'ready',
    value: [{ currency: 'USD', balance: '1234.5' }, { currency: 'CNY', balance: '0' }],
    bonusWallets: [
      { currency: 'USD', balance: '0' }, { currency: 'USD', balance: '0.005' },
      { currency: 'CNY', balance: '0.01' }, { currency: 'USD', balance: '-0.01' },
      { currency: 'USD', balance: '2.345' }, { currency: 'CNY', balance: '1.239' },
    ],
  } });
  assert.deepEqual(await createQuotaReader(h.ctx)('deepseek-account'), [
    { label: 'qmp.balance', value: '$1,234.50' },
    { label: 'qmp.balance', value: '¥0.00' },
    { label: 'qmp.bonus', value: '<$0.01' },
    { label: 'qmp.bonus', value: '¥0.01' },
    { label: 'qmp.bonus', value: '$2.34' },
    { label: 'qmp.bonus', value: '¥1.23' },
  ]);
});

test('signed-out returns empty while failed or rejected host reads throw upward', async () => {
  const signedOut = setup({ result: { ok: true, value: null } });
  assert.deepEqual(await createQuotaReader(signedOut.ctx)('deepseek-account'), []);
  assert.equal(signedOut.calls.balance.length, 1);

  const refused = setup({ result: { ok: false, error: 'private upstream detail' } });
  await assert.rejects(createQuotaReader(refused.ctx)('deepseek-account'), error => {
    assert.equal(error.message, 'account transport');
    assert.ok(!error.message.includes('private'));
    return true;
  });

  const failed = setup({ value: { status: 'failed' } });
  await assert.rejects(createQuotaReader(failed.ctx)('deepseek-account'), { message: 'account balance failed' });

  const thrown = new Error('transport closed');
  const broken = setup({ patch: { remote: { account: { async getBalance() { throw thrown; } } } } });
  await assert.rejects(createQuotaReader(broken.ctx)('deepseek-account'), { message: 'account transport' });

  const metadataFailure = new Error('account: this client build carries no DSH_CLIENT_VERSION');
  const noVersion = setup({ patch: { accountUi: { clientMetadata() { throw metadataFailure; } } } });
  await assert.rejects(createQuotaReader(noVersion.ctx)('deepseek-account'), { message: 'account metadata' });
});

test('malformed balance payloads are rejected instead of shown as zero', async () => {
  const payloads = [
    [{ ok: true, value: { status: 'pending' } }, 'account balance protocol'],
    [{ ok: true, value: { status: 'ready', value: [] } }, 'account balance protocol'],
    [{ ok: true, value: { status: 'ready', value: [{ currency: 'EUR', balance: '1.00' }], bonusWallets: [] } }, 'account balance protocol'],
    [{ ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: '12,34' }], bonusWallets: [] } }, 'account balance protocol'],
    [{ ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: 12.34 }], bonusWallets: [] } }, 'account balance protocol'],
    [{ ok: true, value: { status: 'ready', value: [], bonusWallets: [{ currency: 'USD', balance: 'NaN' }] } }, 'account balance protocol'],
    [null, 'account transport'],
  ];
  for (const [result, message] of payloads) {
    const h = setup({ result });
    await assert.rejects(createQuotaReader(h.ctx)('deepseek-account'), { message });
  }
});

test('uses the registered account subservice and never substitutes undated account snapshots', async () => {
  const balance = { status:'ready', value:[{currency:'CNY',balance:'1'}], bonusWallets:[] };
  const snapshot = { view:{status:'credential-stored'}, details:{balance} };
  const h = setup({ patch: { 'remote.account': { getBalance: async () => ({ok:true,value:balance}) } } });
  const rows = await createQuotaReader(h.ctx)('deepseek-account');
  assert.equal(rows[0].value,'¥1.00'); assert.equal(h.calls.balance.length,0);
  const failed = setup({ value:{status:'failed'}, patch:{accountUi:{clientMetadata:()=>({}),getSnapshot:()=>snapshot}} });
  await assert.rejects(createQuotaReader(failed.ctx)('deepseek-account'), { message:'account balance failed' });
});
test('quota module stays plain CommonJS without runtime dependencies', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'quota.cjs'), 'utf8');
  assert.ok(!/\brequire\s*\(/.test(source));
  assert.deepEqual(Object.keys(require('../src/quota.cjs')), ['createQuotaReader']);
});
