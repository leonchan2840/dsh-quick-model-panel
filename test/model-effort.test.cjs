'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const logic = require('../src/logic.cjs');
const host = require('../src/host-view.cjs');
const { MODEL_EFFORTS_KEY, resolveEffort, preferredEffort, selectionForModelEffort, modelEffortState, createModelEfforts } = logic;
const { sharedModelEfforts, saveModelEffort, currentEffortSelection, effortState } = host;

const model = (id, ids = [], fallback, provider = 'test') => ({
  provider, id, name: id,
  raw: { reasoning: { efforts: ids.map(e => typeof e === 'string' ? { id: e, name: e } : e),
    ...(fallback === undefined ? {} : { defaultEffort: fallback }) } }
});
const a = model('a', ['low', 'high'], 'high');
const b = model('b', ['high', 'max'], 'max');
const c = model('c', ['low', 'medium'], 'medium');
const z = model('z', ['low', 'high']);
const plain = model('plain', []);

function memoryStorage(initial) {
  const data = new Map(initial);
  return { data, storage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } } };
}

test('effort preference priority is local setting, then global setting, then target default', () => {
  assert.deepEqual(preferredEffort(a, 'low', 'max'), { levelId: 'low', source: 'model' });
  assert.deepEqual(preferredEffort(a, null, 'max'), { levelId: 'high', source: 'model' });
  assert.deepEqual(preferredEffort(b, undefined, 'high'), { levelId: 'high', source: 'global' });
  assert.deepEqual(preferredEffort(a, 'ultra', 'max'), { levelId: 'high', source: 'default' });
  assert.deepEqual(preferredEffort(c, 'high', 'low'), { levelId: 'low', source: 'global' });
  assert.deepEqual(preferredEffort(c, 'high', 'max'), { levelId: 'medium', source: 'default' });
  assert.deepEqual(preferredEffort(z, null, 'high'), { levelId: null, source: 'model' });
  assert.deepEqual(preferredEffort(z, undefined, 'high'), { levelId: 'high', source: 'global' });
  assert.deepEqual(preferredEffort(z, undefined, undefined), { levelId: null, source: 'default' });
  assert.deepEqual(preferredEffort(z, 'bogus', 'bogus'), { levelId: null, source: 'default' });
});

test('selection applies the winning preference and omits reasoningEffort only for a provider default', () => {
  assert.deepEqual(selectionForModelEffort(a, 'low', 'max'), { provider: 'test', model: 'a', reasoningEffort: 'low' });
  assert.deepEqual(selectionForModelEffort(a, null, 'max'), { provider: 'test', model: 'a', reasoningEffort: 'high' });
  assert.deepEqual(selectionForModelEffort(b, undefined, 'high'), { provider: 'test', model: 'b', reasoningEffort: 'high' });
  assert.deepEqual(selectionForModelEffort(c, 'high', 'low'), { provider: 'test', model: 'c', reasoningEffort: 'low' });
  assert.deepEqual(selectionForModelEffort(c, 'high', 'max'), { provider: 'test', model: 'c', reasoningEffort: 'medium' });
  const providerDefault = selectionForModelEffort(z, null, 'high');
  assert.deepEqual(providerDefault, { provider: 'test', model: 'z' });
  assert.equal(Object.hasOwn(providerDefault, 'reasoningEffort'), false);
  assert.throws(() => selectionForModelEffort({ provider: '', id: 'm' }, 'low'), TypeError);
});

test('wide rows always show preference, main panel shows the actual session effort', () => {
  assert.deepEqual(modelEffortState(a, { defaultLabel: '默认' }), {
    levels: [{ id: 'low', label: 'low' }, { id: 'high', label: 'high' }], index: 1, overridden: false });
  assert.deepEqual(modelEffortState(z, { local: null, defaultLabel: '默认' }), {
    levels: [{ id: null, label: '默认' }, { id: 'low', label: 'low' }, { id: 'high', label: 'high' }], index: 0, overridden: true });
  assert.equal(modelEffortState(z, { local: 'high', global: 'low', defaultLabel: '默认' }).index, 2);
  assert.equal(modelEffortState(z, { global: 'low', defaultLabel: '默认' }).index, 1);
  assert.equal(modelEffortState(z, { global: 'low', defaultLabel: '默认' }).overridden, false);
  const wide = modelEffortState(a, { local:'low', global:'high' });
  assert.equal(wide.index, 0); assert.equal(wide.overridden, true);
  assert.equal(effortState(a, {reasoningEffort:'high'}, resolveEffort).index, 1);
  assert.equal(effortState(a, {reasoningEffort:'low'}, resolveEffort).index, 0);
  assert.equal(effortState(a, {reasoningEffort:'stale'}, resolveEffort).index, -1);
  assert.equal(effortState(z, {}, resolveEffort).index, 0);
  assert.equal(modelEffortState(z, {local:'high'}).index, 2);
  const labels = model('m', [{ id: 'l', name: '低' }, { id: 'h', name: '高' }]);
  assert.deepEqual(modelEffortState(labels, { defaultLabel: '默认' }).levels, [{ id: null, label: '默认' }, { id: 'l', label: '低' }, { id: 'h', label: '高' }]);
  assert.deepEqual(modelEffortState(plain), { levels: [], index: -1, overridden: false });
});

test('model effort storage keeps provider+id separate and persists real levels plus explicit null', () => {
  const { data, storage } = memoryStorage();
  const sameIdOtherProvider = model('a', ['low', 'high'], 'high', 'other');
  const otherIdSameProvider = model('other', ['low', 'high'], 'high');
  const store = createModelEfforts(storage);
  assert.equal(store.get(a), undefined);
  let result = store.set(a, 'low');
  assert.deepEqual({ ok: result.ok, status: result.status, persisted: result.persisted }, { ok: true, status: 'added', persisted: true });
  assert.equal(store.set(sameIdOtherProvider, null).ok, true);
  assert.equal(store.set(otherIdSameProvider, 'high').ok, true);
  assert.deepEqual(JSON.parse(data.get(MODEL_EFFORTS_KEY)), { version: 1, efforts: [
    { provider: 'test', id: 'a', levelId: 'low' },
    { provider: 'other', id: 'a', levelId: null },
    { provider: 'test', id: 'other', levelId: 'high' },
  ] });
  assert.equal(store.get(a), 'low');
  assert.equal(store.get(sameIdOtherProvider), null);
  assert.equal(store.get(otherIdSameProvider), 'high');
  const reopened = createModelEfforts(storage);
  assert.equal(reopened.get(a), 'low');
  result = reopened.set(a, 'low');
  assert.equal(result.status, 'unchanged'); assert.equal(result.persisted, false);
  result = reopened.set(a, 'high');
  assert.equal(result.status, 'updated'); assert.equal(result.persisted, true);
  result = reopened.reset(sameIdOtherProvider);
  assert.deepEqual({ ok: result.ok, status: result.status, persisted: result.persisted }, { ok: true, status: 'removed', persisted: true });
  assert.equal(reopened.get(sameIdOtherProvider), undefined);
  assert.equal(reopened.get(a), 'high');
  result = reopened.reset(sameIdOtherProvider);
  assert.equal(result.ok, true); assert.equal(result.status, 'absent'); assert.equal(result.persisted, false);
  for (const bad of [undefined, '', '   ', 3, {}]) assert.equal(reopened.set(a, bad).status, 'invalid-level');
  assert.equal(reopened.set({ provider: 'test' }, 'low').status, 'invalid-model');
  assert.equal(reopened.reset(null).status, 'invalid-model');
  assert.equal(reopened.get({ id: 'a' }), undefined);
});

test('corrupt or hostile stored values are ignored safely and fixed by an explicit write', () => {
  const { data, storage } = memoryStorage();
  const store = createModelEfforts(storage);
  data.set(MODEL_EFFORTS_KEY, '{not json');
  assert.deepEqual(store.read(), []);
  assert.equal(store.set(a, 'low').ok, true);
  assert.deepEqual(JSON.parse(data.get(MODEL_EFFORTS_KEY)).efforts, [{ provider: 'test', id: 'a', levelId: 'low' }]);
  data.set(MODEL_EFFORTS_KEY, JSON.stringify({ version: 1, efforts: [
    { provider: 'p', id: 'm', levelId: null },
    { provider: 'p', id: 'm', levelId: 'high' },
    { provider: '', id: 'x', levelId: 'low' },
    { provider: 'p', id: 'n', levelId: 5 },
    { provider: 'p', id: 'k', levelId: 'low', raw: { secret: true } },
    null,
  ] }));
  assert.deepEqual(store.read(), [
    { provider: 'p', id: 'm', levelId: 'high' },
    { provider: 'p', id: 'k', levelId: 'low' },
  ]);
  data.set(MODEL_EFFORTS_KEY, JSON.stringify({ version: 2, efforts: [{ provider: 'p', id: 'm', levelId: 'low' }] }));
  assert.deepEqual(store.read(), []);
  const weird = model('<img src=x onerror=bad>', ['low'], 'low', '__proto__');
  data.clear();
  assert.equal(store.set(weird, 'low').ok, true);
  const saved = JSON.parse(data.get(MODEL_EFFORTS_KEY)).efforts[0];
  assert.deepEqual(saved, { provider: '__proto__', id: weird.id, levelId: 'low' });
  assert.equal(Object.getPrototypeOf(saved), Object.prototype);
  assert.equal({}.polluted, undefined);
  assert.equal(sharedModelEfforts(storage, createModelEfforts).get(weird), 'low');
});

test('storage failures keep the last good entries, publish nothing and report storage-error', () => {
  const { data, storage } = memoryStorage();
  const store = createModelEfforts(storage);
  store.set(a, 'low');
  const before = data.get(MODEL_EFFORTS_KEY);
  let fail = true;
  storage.setItem = (key, value) => { if (fail) throw new Error('quota'); data.set(key, value); };
  let result = store.set(a, 'high');
  assert.deepEqual([result.ok, result.status, result.persisted], [false, 'storage-error', false]);
  assert.equal(store.get(a), 'low');
  assert.equal(data.get(MODEL_EFFORTS_KEY), before);
  result = store.reset(a);
  assert.equal(result.ok, false);
  assert.equal(store.get(a), 'low');
  fail = false;
  const getItem = storage.getItem;
  storage.getItem = () => { throw new Error('denied'); };
  assert.equal(store.get(a), 'low');
  result = store.set(b, 'max');
  assert.equal(result.status, 'storage-error');
  assert.equal(data.get(MODEL_EFFORTS_KEY), before);
  storage.getItem = getItem;
  assert.equal(createModelEfforts(storage).read().length, 1);
});

test('shared model efforts notify once per real change and expose explicit null distinctly', () => {
  const { data, storage } = memoryStorage();
  let fail = false;
  const setItem = storage.setItem;
  storage.setItem = (key, value) => { if (fail) throw new Error('full'); setItem(key, value); };
  const shared = sharedModelEfforts(storage, createModelEfforts);
  let changes = 0;
  const stop = shared.subscribe(() => changes++);
  assert.equal(shared.get(a), undefined);
  assert.equal(shared.set(a, 'low').ok, true);
  assert.equal(changes, 1); assert.equal(shared.get(a), 'low');
  const snapshot = shared.getSnapshot();
  shared.refresh();
  assert.strictEqual(shared.getSnapshot(), snapshot); assert.equal(changes, 1);
  assert.equal(shared.set(a, 'low').status, 'unchanged'); assert.equal(changes, 1);
  assert.equal(shared.set(a, 'high').ok, true); assert.equal(changes, 2); assert.equal(shared.get(a), 'high');
  assert.equal(shared.set(b, null).ok, true); assert.equal(changes, 3); assert.equal(shared.get(b), null);
  fail = true;
  const before = shared.getSnapshot();
  assert.equal(shared.set(a, 'low').ok, false);
  assert.strictEqual(shared.getSnapshot(), before); assert.equal(changes, 3); assert.equal(shared.get(a), 'high');
  fail = false;
  assert.equal(shared.reset(a).ok, true); assert.equal(changes, 4); assert.equal(shared.get(a), undefined);
  stop();
  assert.equal(shared.set(a, 'low').ok, true); assert.equal(changes, 4);
  // 另一个窗口的写入在本窗口 refresh 后可见，且不留下旧键。
  const other = sharedModelEfforts(storage, createModelEfforts);
  other.set(c, 'low');
  shared.refresh();
  assert.equal(shared.get(c), 'low');
  assert.equal([...data.keys()].every(key => key === MODEL_EFFORTS_KEY), true);
});

test('wide edits and reset need only local storage, including off, default, and same ID on another channel', () => {
  const { storage } = memoryStorage(), store = sharedModelEfforts(storage, createModelEfforts);
  const other = model('a', ['off','max'], 'max', 'other');
  const save = (m,id) => saveModelEffort(store,m,id,resolveEffort);
  assert.equal(save(a,'low'),true); assert.equal(save(other,'off'),true);
  assert.equal(save(z,null),true); assert.equal(save(b,'max'),true);
  assert.equal(save(plain,'high'),false); assert.equal(save(a,'unknown'),false);
  const reopened = sharedModelEfforts(storage, createModelEfforts);
  assert.deepEqual([a,other,z,b].map(reopened.get),['low','off',null,'max']);
  assert.equal(selectionForModelEffort(a,reopened.get(a),'high').reasoningEffort,'low');
  assert.equal(save(a,undefined),true); assert.equal(store.get(a),undefined);
  assert.equal(store.get(other),'off');
});

test('editing one row changes only its snapshot, failed persistence keeps the prior effort', () => {
  const {storage} = memoryStorage(), store = sharedModelEfforts(storage,createModelEfforts);
  const rows = [a,b,c,z], changed = [];
  let prev = rows.map(store.get);
  store.subscribe(() => {
    const next = rows.map(store.get);
    changed.push(rows.filter((m,i)=>!Object.is(prev[i], next[i])).map(m=>m.id)); prev = next;
  });
  for(const id of ['low','high','high']) assert.equal(saveModelEffort(store,a,id,resolveEffort),true);
  storage.setItem = () => { throw Error('full'); };
  assert.equal(saveModelEffort(store,a,'low',resolveEffort),false);
  assert.equal(saveModelEffort(store,a,undefined,resolveEffort),false);
  assert.equal(store.get(a),'high'); assert.deepEqual(changed,[['a'],['a']]);
});

test('main effort writes the same provider and model, refuses stale targets and omits explicit default', () => {
  const before = { provider:'test',model:'a',reasoningEffort:'high' };
  const level = effortState(a,before,resolveEffort).levels[0];
  const next = currentEffortSelection(a,level,before);
  assert.deepEqual(next,{...before,reasoningEffort:'low'});
  assert.equal(effortState(a,next,resolveEffort).index,0);
  for(const stale of [null,{...before,provider:'other'},{...before,model:'b'}])
    assert.equal(currentEffortSelection(a,level,stale),null);
  const current = {...before,model:'z'};
  assert.deepEqual(currentEffortSelection(z,{id:null},current),{provider:'test',model:'z'});
});

test('a newer same-model projection does not discard the next explicit main-panel choice', () => {
  const m = model('x',['low','medium','high']);
  const opened = {provider:'test',model:'x',reasoningEffort:'low'};
  const high = effortState(m,opened,resolveEffort).levels.find(level => level.id === 'high');
  const live = {...opened,reasoningEffort:'medium'};
  assert.deepEqual(currentEffortSelection(m,high,live),{...live,reasoningEffort:'high'});
  assert.equal(currentEffortSelection(m,undefined,live),null);
});
