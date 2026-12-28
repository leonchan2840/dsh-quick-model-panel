'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { panelLanguage, LANGUAGE_KEY, defaultName } = require('../src/host-view.cjs');
const host = require('../src/host-locales.json'), view = require('../src/view-locales.json');
const translate = lang => key => host[lang][key] ?? view[lang][key];

test('removed Max stays as its original ID in the trigger and never marks High active or becomes selectable', () => {
  const { effortState } = require('../src/host-view.cjs');
  const { resolveEffort } = require('../src/logic.cjs');
  const { triggerSummary } = require('../src/view.cjs');
  const model = {raw:{reasoning:{efforts:[{id:'high',name:'High'}],defaultEffort:'high'}}};
  const state = effortState(model,{reasoningEffort:'max'},resolveEffort,'默认');
  assert.equal(state.index,-1);
  assert.deepEqual(state.levels.map(x=>x.id),['high']);
  assert.equal(triggerSummary('M',state.levels,state.index,'','max','p',state.retained.label).effort,'max');
});

test('language follows host until selected, synchronizes subscribers and persists only the language code', () => {
  const values = new Map(), updates = [];
  const storage = {getItem:key=>values.get(key),setItem:(k,v)=>values.set(k,v)};
  const panel = panelLanguage(storage);
  assert.equal(panel.snapshot(), null);
  const stop = panel.subscribe(()=>updates.push(panel.snapshot()));
  assert.equal(panel.set('en'), true);
  assert.equal(panelLanguage(storage).snapshot(),'en');
  assert.deepEqual([...values],[[LANGUAGE_KEY,'en']]);
  assert.equal(panel.set('other'),false);
  panel.update('zh'); panel.update('zh'); stop(); panel.update(null);
  assert.deepEqual(updates,['en','zh']);
  assert.equal(panel.snapshot(),null);
});

test('blocked storage does not prevent a live language switch or report a saved preference', () => {
  const fail=()=>{throw Error('unavailable')};
  const panel=panelLanguage({getItem:fail,setItem:fail});
  assert.equal(panel.snapshot(),null); assert.equal(panel.set('en'),false);assert.equal(panel.snapshot(),'en');
});

test('both dictionaries cover the same labels and the English interface has no Chinese fallback', () => {
  for(const dict of [host,view]) {
    assert.deepEqual(Object.keys(dict.zh).sort(),Object.keys(dict.en).sort());
    for(const value of Object.values(dict.en)) assert.ok(value && !/\p{Script=Han}/u.test(value));
  }
  assert.equal(host.en['host.language'],'Panel language');
  assert.equal(host.zh['host.language'],'面板语言');
});

test('切换语言只翻译默认文案，不翻译基础数据名称',()=>{
  const level={id:'max',label:'原生最高'};
  assert.equal(defaultName(translate('zh'),level),'默认（原生最高）');
  assert.equal(defaultName(translate('en'),level),'Default (原生最高)');
  assert.equal(defaultName(translate('zh')),'默认');
});
