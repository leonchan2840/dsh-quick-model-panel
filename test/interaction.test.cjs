'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const { panelLayout, primaryGeometry, settingsGeometry, sameLayout, containsEvent, stopComposerEvent, remoteBlocked, tabStops } = require('../src/view.cjs');

// 只测生产中实际调用的几何/事件辅助函数，不伪造 React hooks、DOM 或页面。
test('bottom anchor uses a stable top budget, never content-dependent bottom', () => {
  const viewport = { width: 1200, height: 900 };
  const anchor = { left: 800, top: 800, bottom: 830 };
  const result = panelLayout(viewport, anchor);
  assert.deepEqual(result, { width: 340, left: 504, side: 'right', top: 232, height: 560, above: true, edge: 108, maxHeight: 784 });
  assert.equal('bottom' in result, false);
  // 收藏数量、loading 和展开层数不是几何输入；同一触发器不移动。
  for (const favorites of [[], ['a'], ['a', 'b', 'c', 'd', 'e']]) {
    assert.deepEqual(panelLayout(viewport, { ...anchor, favorites, pending: true }), result);
  }
});
test('primary follows natural content height independently of the secondary 560px budget', () => {
  const search = panelLayout({ width: 1200, height: 900 }, { left: 800, top: 800, bottom: 830 });
  assert.deepEqual(primaryGeometry(search), { bottom: 108, maxHeight: 784 });
  assert.equal(search.top, 232);
  assert.equal(search.height, 560);
  assert.deepEqual(primaryGeometry({ ...search, height: 200, top: 592 }), { bottom: 108, maxHeight: 784 });
  assert.deepEqual(primaryGeometry(null), {});
});
test('right settings align with the gear for either direction; inside settings keep the trigger anchor', () => {
  const layout = (width, top) => panelLayout({ width, height: 900 }, { left: 20, top, bottom: top + 30 });
  assert.deepEqual(settingsGeometry(layout(1200, 800)),
    { position: 'absolute', top: 0, left: 348, width: 340, maxHeight: 'calc(100% + 100px)' });
  assert.deepEqual(settingsGeometry(layout(1200, 20)),
    { position: 'absolute', top: 0, left: 348, width: 340, maxHeight: 834 });
  assert.deepEqual(settingsGeometry(layout(320, 800)),
    { position: 'fixed', left: 8, width: 304, bottom: 108, maxHeight: 784 });
});
test('favorite changes leave only the trigger-facing edge pinned on both sides', () => {
  for (const top of [20, 329, 330, 500]) {
    const anchor = { top, bottom: top + 30, left: 20 };
    const style = primaryGeometry(panelLayout({ width: 800, height: 600 }, anchor));
    assert.deepEqual(style, top >= 330 ? { bottom: 608 - top, maxHeight: top - 16 }
      : { top: top + 38, maxHeight: 554 - top });
  }
  assert.doesNotMatch(source('src/view.cjs'), /primaryTopRef|setPrimaryHeight/);
});
test('top anchors and very short windows preserve the physical viewport boundary', () => {
  const anchor = { left: 40, top: 20, bottom: 50 };
  for (const height of [300, 600]) {
    assert.deepEqual(primaryGeometry(panelLayout({ width: 900, height }, anchor)), { top: 58, maxHeight: height - 66 });
  }
});
test('top anchor remains below trigger with a viewport-limited search height', () => {
  assert.deepEqual(panelLayout({ width: 900, height: 600 }, { left: 40, top: 20, bottom: 50 }),
    { width: 340, left: 40, side: 'right', top: 58, height: 534, above: false, edge: 58, maxHeight: 534 });
});
test('desktop boundary and narrow inside panel stay on-screen', () => {
  const a = { left: 500, top: 400, bottom: 430 };
  const desktop = panelLayout({ width: 704, height: 700 }, a);
  assert.equal(desktop.side, 'inside');
  assert.equal(desktop.left, 356);
  const narrow = panelLayout({ width: 320, height: 600 }, a);
  assert.equal(narrow.side, 'inside');
  assert.equal(narrow.width, 304);
  assert.equal(narrow.left, 8);
  assert.ok(narrow.top >= 8 && narrow.top + narrow.height <= 592);
  assert.match(source('src/view.cjs'), /className: 'dsh-qmp-primary',\s*style: wide \|\| \(position\?\.side === 'inside' && \(searchOpen \|\| settingsOpen\)\) \? \{ display: 'none' \}/);
});
test('radio tab stops contain the checked member of each group, not three fake endpoints', () => {
  const radio = (value, checked) => ({ type: 'radio', name: 'team', value, checked });
  const header = { type: 'button' }, slider = { type: 'range' };
  const group = [radio('on', false), radio('off', true), radio('inherit', false)];
  assert.deepEqual(tabStops([header, ...group, slider]), [header, group[1], slider]);
  assert.deepEqual(tabStops([header, ...group]), [header, group[1]]);
  assert.deepEqual(tabStops([header, radio('on', false), radio('off', false)]).length, 2);
});
test('unchanged measurements can preserve React state identity', () => {
  const previous = panelLayout({ width: 1200, height: 900 }, { left: 800, top: 800, bottom: 830 });
  assert.equal(sameLayout(previous, { ...previous }), true);
  assert.equal(sameLayout(previous, { ...previous, top: previous.top - 1 }), false);
  assert.equal(sameLayout(previous, { ...previous, height: 300 }), false);
  assert.equal(sameLayout(null, previous), false);
});

test('native composedPath recognizes either independent portal layer', () => {
  const trigger = new EventTarget(), primary = new EventTarget(), secondary = new EventTarget();
  const roots = [trigger, primary, secondary];
  for (const target of roots) {
    target.addEventListener('pointerdown', event => {
      assert.equal(containsEvent(event, roots), true);
      // React SyntheticEvent 包装仍读取实际 nativeEvent.composedPath。
      assert.equal(containsEvent({ nativeEvent: event, target: event.target }, roots), true);
    });
    target.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
  }
  const outside = new EventTarget();
  outside.addEventListener('pointerdown', event => assert.equal(containsEvent(event, roots), false));
  outside.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
});
test('panel settings use an independent side panel, real radio controls and the same range geometry', () => {
  const view = source('src/view.cjs'), host = source('src/host-view.cjs'), css = source('src/panel.css');
  assert.match(view, /className: 'dsh-qmp-settings-panel', role: 'dialog'/);
  assert.match(view, /settingsOpen && settingsNode \? h\('section'/);
  assert.match(view, /teamNode \? h\('div', \{ className: 'dsh-qmp-team' \}, teamNode\) : null\),\s*settingsOpen/);
  assert.match(view, /closeSettings\(false\); cancelDrag\(\); searchOpenRef\.current = true/);
  assert.match(view, /closeSearch\(\); cancelDrag\(\); settingsOpenRef\.current = true/);
  assert.match(view, /settingsRef\.current\?\.focus/);
  assert.match(view, /settingsOpenRef\.current \? settingsRef\.current/);
  assert.match(view, /settingsRef\.current\]/);
  assert.match(host, /role: 'radiogroup'/);
  assert.match(host, /type: 'radio'/);
  assert.match(host, /disabled: !enabled \|\| saving/);
  assert.match(host, /scope\.focus\(\{ preventScroll: true \}\)/);
  assert.match(host, /scope\.ownerDocument\.activeElement !== scope/);
  assert.match(host, /el\.name === input\.name && el\.checked && !el\.disabled/);
  assert.match(host, /disabled: !enabled \|\| saving \|\| levels\.length < 2/);
  assert.doesNotMatch(host, /f\.message|res\?\.error\?\.message|describe\(err\)/);
  assert.match(view, /event\.key !== 'Escape' \|\| !containsEvent\(event, roots\(\)\)/);
  assert.match(view, /tabStops\(Array\.from\(scope\.querySelectorAll\(focusable\)\)/);
  assert.match(host, /\['on', t\('host.on'\)\], \['off', t\('host.off'\)\], \['inherit', t\('host.inherit'\)\]/);
  assert.match(host, /h\(Five, \{ id: id \+ '-range'/);
  assert.match(view, /h\(Five, \{ id: effortId \+ '-range'/);
  assert.match(css, /\.dsh-qmp-stop[^{}]*::before[^}]*width: var\(--qmp-segment\)/);
  assert.match(css, /\.dsh-qmp-stop\.is-inherited i [^}]*border: 2px solid currentColor/);
  assert.match(css, /\.dsh-qmp-settings-panel \{ display: flex; flex-direction: column/);
  assert.doesNotMatch(css, /\.dsh-qmp-settings-button/);
});
test('null refs and detached event have no inside hit', () => {
  assert.equal(containsEvent(new Event('pointerdown'), [null, null, null]), false);
});
test('pointer/mouse/click isolation stops native bubbling without cancelling focus defaults', () => {
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    const target = new EventTarget();
    let received = 0;
    target.addEventListener(type, event => {
      stopComposerEvent(event);
      received++;
      assert.equal(event.cancelBubble, true);
      assert.equal(event.defaultPrevented, false);
    });
    const event = new Event(type, { bubbles: true, cancelable: true });
    assert.equal(target.dispatchEvent(event), true);
    assert.equal(received, 1);
  }
});
test('native same-target handlers are preserved, unlike stopImmediatePropagation', () => {
  const target = new EventTarget();
  let delivered = 0;
  target.addEventListener('click', stopComposerEvent);
  target.addEventListener('click', () => delivered++);
  target.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(delivered, 1);
});
test('remote operation gating separates actual lock, host pending and local in-flight', () => {
  assert.equal(remoteBlocked(false, false, false), false);
  for (const flags of [[true, false, false], [false, true, false], [false, false, true]]) {
    assert.equal(remoteBlocked(...flags), true);
  }
  assert.equal(remoteBlocked(undefined, undefined, false), false);
});

test('outside click and Escape cannot restore the effort captured when the panel opened', () => {
  const view = source('src/view.cjs');
  const close = view.slice(view.indexOf('function closePanel('), view.indexOf('function showSearch('));
  const cancel = view.slice(view.indexOf('function cancelDraft('), view.indexOf('function commitDraft('));
  assert.doesNotMatch(close + cancel, /effortIndex/);
  assert.match(close, /if \(previewRef\.current !== null\) cancelDraft\(\)/);
  assert.match(cancel, /setPreview\(null\)/);
  assert.match(view, /const safePreview = .*\? preview : effortIndex;/);
  assert.match(view, /run\(\(\) => onEffort\(index\)\)\.then\(\(\) => \{\s*if \(mounted.current\) setPreview\(null\)/);
});

test('wide edits bypass the shared pending gate and subscribe to a single model value', () => {
  const view = source('src/view.cjs'), host = source('src/host-view.cjs');
  const save = view.slice(view.indexOf('function saveDepth('), view.indexOf('const removedFavoriteFocus'));
  assert.match(save, /onModelEffort\(model, levelId\)/);
  assert.doesNotMatch(save, /\brun\(|setBusy|onSelect|setNotice/);
  const write = host.slice(host.indexOf('function onModelEffort('), host.indexOf('function mutateFavorites('));
  assert.match(write, /saveModelEffort\(effortStore/);
  assert.doesNotMatch(write, /dir\.select|setPending|\.load\(/);
  assert.doesNotMatch(host, /useSyncExternalStore\(effortStore\.subscribe/);
  assert.match(source('src/expanded.cjs'), /useSyncExternalStore\(store.subscribe, \(\) => store.get\(model\)\)/);
  assert.doesNotMatch(source('src/panel.css'), /\.dsh-qmp input:disabled\s*\{[^}]*opacity/);
  assert.doesNotMatch(source('src/expanded.css'), /:has\(:focus-visible\) ~ \.dsh-qmp-columns/);
});
