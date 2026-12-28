'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { channelModels, effortControls } = require('../src/expanded.cjs');
const { visibleChannel } = require('../src/view.cjs');
const { normalizeModels, resolveEffort } = require('../src/logic.cjs');
const { effortState } = require('../src/host-view.cjs');
const read = name => readFileSync(join(__dirname, '../src', name), 'utf8');
const make = (ids, selected, defaultEffort) => {
  const model = { raw: { reasoning: { defaultEffort, efforts: ids.map(id => ({ id, name: id })) } } };
  return effortControls(effortState(model, { reasoningEffort: selected }, resolveEffort, '默认'));
};

test('scroll highlights the section at the top and reaches a short last channel', () => {
  const sections = [{ id:'a', top:-60 }, { id:'b', top:22 }, { id:'c', top:220 }];
  assert.equal(visibleChannel([],0,0),'');
  assert.equal(visibleChannel(sections,0,300),'');
  assert.equal(visibleChannel(sections,60,300),'b');
  assert.equal(visibleChannel(sections,100,0.5),'c');
  assert.equal(visibleChannel([{id:'a',top:-10},{id:'b',top:150}],10,250),'a');
});
test('current model follows the favorite list divider and precedes the effort label', () => {
  const view = read('view.cjs');
  const order = ["className: 'dsh-qmp-favorites'", "className: 'dsh-qmp-effort'", "className: 'dsh-qmp-current'", "htmlFor: effortId"].map(s => view.indexOf(s));
  assert.ok(order.every((n,i) => n >= 0 && (!i || order[i-1] < n)));
  assert.match(view, /onScroll: wide \? followChannel/);
  assert.match(view, /scope = wide && channel !== null \? '' : channel/);
});
test('expanded filters use exact provider and model pairs including the starred scope', () => {
  const models = normalizeModels([
    { id: 'a', name: 'Cloud', models: [{ id: 'm', name: 'Astra' }, { id: 'other' }] },
    { id: 'b', name: 'Cloud', models: [{ id: 'm', name: 'Astra' }] },
  ]);
  const favorites = [{ provider: 'b', id: 'm' }];
  assert.deepEqual(channelModels(models, '', favorites, 'cloud'), models);
  assert.deepEqual(channelModels(models, 'a', favorites, 'astra'), [models[0]]);
  assert.deepEqual(channelModels(models, null, favorites, 'astra'), [models[2]]);
  assert.deepEqual(channelModels(models, null, favorites, 'other'), []);
});
test('no independent thinking switch inferred from provider default or missing metadata', () => {
  assert.equal(make([], null).choices.length, 0);
  const s = make(['low', 'high']);
  assert.equal(s.off, undefined); assert.equal(s.stopped, false);
  assert.deepEqual(s.choices.map(x => x.id), [null, 'low', 'high']);
  assert.equal(s.current.id, null);
  assert.equal(make(['off'], 'off').firstOn, undefined);
});
test('the off choice does not shift slider commits or turn provider default into on', () => {
  for (const off of ['off','none','disabled','Off']) {
    const stopped = make(['low', off, 'high'], off);
    assert.equal(stopped.stopped, true); assert.equal(stopped.firstOn.id, 'low');
    assert.equal(stopped.off.id, off);
    const high = make(['low', off, 'high'], 'high', 'high');
    assert.equal(high.index, 1); assert.equal(high.choices[high.index].id, 'high');
  }
});
test('primary header owns the expansion action beside settings, with shared list controls', () => {
  const view = read('view.cjs');
  const header = view.slice(view.indexOf("className: 'dsh-qmp-primary'"), view.indexOf('!searchOpen && errorNotice()'));
  assert.match(header,/ref: expandRef,[\s\S]+showSearch\(true\)[\s\S]+ref: settingsButtonRef/);
  assert.match(view,/wide && nested && !extra \? h\(ModelEffort/);
  assert.match(view,/groups\.map\(channelSection\)/);
  assert.equal(view.match(/className: 'dsh-qmp-star'/g).length, 1);
  assert.match(read('expanded.cjs'),/h\(Five, \{ compact:true/);
  assert.match(read('five.cjs'),/type:'range', min:0, max:slots\.length-1/);
  assert.match(read('expanded.css'),/prefers-reduced-motion: no-preference/);
});
test('wide favorites restore focus after removal and distinguish an empty list from a search miss', () => {
  const view = read('view.cjs');
  assert.match(view, /!origin\.nested \|\| \(wide && channel === null\)/);
  assert.match(view, /!active\.isConnected\) \(wide \? inputRef : searchButtonRef\)/);
  assert.match(view, /!favoritePairs\.length && !normalizedQuery \? 'emptyFavorites' : 'noModels'/);
  assert.match(view, /wide \? \{ display: 'contents' \}/);
  assert.match(view, /role: wide \? 'presentation' : 'dialog'/);
});
