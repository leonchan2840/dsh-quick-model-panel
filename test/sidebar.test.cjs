'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const sidebar = require('../src/sidebar.cjs');
const {
  createSidebar, SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_RAIL_WIDTH,
  SIDEBAR_NARROW_BREAKPOINT, SIDEBAR_KEY_STEP, SIDEBAR_KEY_STEP_LARGE, clampSidebarWidth, sidebarWidthForKey,
  isNarrowBody, channelItemKey, channelSelectionKey, buildChannelItems, nextItemIndex, isInsideEvent,
} = sidebar;
const src = source('src/sidebar.cjs'), css = source('src/sidebar.css');
const labels = { 'qmp.allChannels': '全部渠道', 'qmp.favorites': '星标模型' };
const t = key => labels[key];

test('exports a dependency-free component factory and the agreed sizing contract', () => {
  assert.equal(typeof createSidebar, 'function');
  assert.deepEqual([SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_RAIL_WIDTH,
    SIDEBAR_NARROW_BREAKPOINT, SIDEBAR_KEY_STEP, SIDEBAR_KEY_STEP_LARGE], [190, 168, 280, 44, 700, 16, 32]);
  // 构建器会把源码包进无 require 的模块闭包，组件源码不能自行加载 React 或样式。
  assert.doesNotMatch(src, /\brequire\s*\(/);
  const hooks = { createElement() {}, useState() {}, useRef() {}, useEffect() {}, useLayoutEffect() {}, useId() { return ':r0:'; } };
  assert.equal(typeof createSidebar(hooks), 'function');
});

test('width clamp keeps the drag and keyboard range inside 168–280 with 190 as default', () => {
  assert.equal(clampSidebarWidth(190), 190);
  assert.equal(clampSidebarWidth(100), 168);
  assert.equal(clampSidebarWidth(400), 280);
  assert.equal(clampSidebarWidth(200.6), 201);
  for (const bad of [undefined, null, NaN, Infinity, -Infinity, 'wide', {}, []]) assert.equal(clampSidebarWidth(bad), 190);
});

test('resizer keyboard steps 16px, Shift 32px, Home/End jump to limits', () => {
  assert.equal(sidebarWidthForKey(190, 'ArrowRight'), 206);
  assert.equal(sidebarWidthForKey(190, 'ArrowLeft'), 174);
  assert.equal(sidebarWidthForKey(190, 'ArrowRight', true), 222);
  assert.equal(sidebarWidthForKey(190, 'ArrowLeft', true), 168);
  assert.equal(sidebarWidthForKey(200, 'ArrowLeft', true), 168);
  assert.equal(sidebarWidthForKey(168, 'ArrowLeft'), 168);
  assert.equal(sidebarWidthForKey(280, 'ArrowRight', true), 280);
  assert.equal(sidebarWidthForKey(280, 'ArrowLeft', true), 248);
  assert.equal(sidebarWidthForKey(230, 'Home'), 168);
  assert.equal(sidebarWidthForKey(230, 'End'), 280);
  for (const key of ['Enter', ' ', 'Tab', 'ArrowUp', 'ArrowDown', 'a']) assert.equal(sidebarWidthForKey(230, key), null);
});

test('narrow mode is decided by the parent content width below 700px; unknown widths do not flip it', () => {
  assert.equal(isNarrowBody(699), true);
  assert.equal(isNarrowBody(700), false);
  assert.equal(isNarrowBody(701), false);
  assert.equal(isNarrowBody(988), false);
  for (const bad of [0, -1, NaN, Infinity, undefined, null, '699']) assert.equal(isNarrowBody(bad), false);
});

test('selection sentinels never collide with a real channel id named all or fav', () => {
  assert.equal(channelSelectionKey(''), 'all');
  assert.equal(channelSelectionKey(undefined), 'all');
  assert.equal(channelSelectionKey(null), 'fav');
  assert.equal(channelSelectionKey('deep'), 'channel:deep');
  assert.equal(channelSelectionKey('all'), 'channel:all');
  assert.equal(channelSelectionKey('fav'), 'channel:fav');
  assert.notEqual(channelSelectionKey('all'), channelSelectionKey(''));
  assert.notEqual(channelSelectionKey('fav'), channelSelectionKey(null));
  assert.equal(channelItemKey('a:b'), 'channel:a:b');
  assert.equal(channelItemKey(7), 'channel:7');
});

test('items follow channel order, sum model counts and hand back the original onChannel values', () => {
  const calls = [];
  const channels = [
    { id: 'deep', name: 'DeepSeek Account', models: [{}, {}] },
    { id: 'same', name: 'same', models: [{}] },
    { id: 'blank', name: '   ', models: [] },
    { id: 'odd', name: '  带空格  ', models: [{}, {}, {}] },
  ];
  const items = buildChannelItems(channels, 3, key => { calls.push(key); return labels[key]; });
  assert.deepEqual(calls, ['qmp.allChannels', 'qmp.favorites']);
  assert.deepEqual(items.map(item => item.type), ['item', 'divider', 'item', 'item', 'item', 'item', 'item']);
  assert.deepEqual(items[2], { type: 'item', key: 'all', value: '', label: '全部渠道', count: 6, icon: 'all', title: '全部渠道' });
  assert.deepEqual(items[0], { type: 'item', key: 'fav', value: null, label: '星标模型', count: 3, icon: 'star', title: '星标模型' });
  assert.equal(items[1].key, 'rule');
  const real = items.filter(item => item.type === 'item').slice(2);
  assert.deepEqual(real.map(({ key, value, label, count }) => ({ key, value, label, count })), [
    { key: 'channel:deep', value: 'deep', label: 'DeepSeek Account', count: 2 },
    { key: 'channel:same', value: 'same', label: 'same', count: 1 },
    { key: 'channel:blank', value: 'blank', label: 'blank', count: 0 },
    { key: 'channel:odd', value: 'odd', label: '  带空格  ', count: 3 },
  ]);
  assert.equal(real[0].title, 'DeepSeek Account · deep');
  assert.equal(real[1].title, 'same');
  assert.equal(new Set(items.filter(item => item.type === 'item').map(item => item.key)).size, 6);
  // 原值原样返回，空字符串=全部、null=星标、其他=渠道 id。
  const picked = [];
  for (const item of items) if (item.type === 'item') picked.push(item.value);
  assert.deepEqual(picked, [null, '', 'deep', 'same', 'blank', 'odd']);
});

test('duplicate display names stay distinct by id; favorite and channel counts guard bad input', () => {
  const dup = buildChannelItems([{ id: 'a', name: '同名', models: [] }, { id: 'b', name: '同名', models: [] }], 0, t);
  assert.deepEqual(dup.filter(item => item.type === 'item').map(item => item.key), ['fav', 'all', 'channel:a', 'channel:b']);
  assert.deepEqual(dup.filter(item => item.type === 'item').slice(2).map(item => item.label), ['同名', '同名']);
  assert.equal(buildChannelItems([{ id: 'x', name: 'x', models: null }], 0, t).find(item => item.key === 'channel:x').count, 0);
  for (const bad of [undefined, null, NaN, -2, '3', Infinity]) assert.equal(buildChannelItems([], bad, t)[0].count, 0);
  assert.equal(buildChannelItems([], 7.9, t)[0].count, 7);
  assert.equal(buildChannelItems(undefined, 1, t).length, 3);
  // 不复制或改写调用方渠道数组/顺序。
  const input = [{ id: 'z', name: 'Z', models: [] }];
  buildChannelItems(input, 1, t);
  assert.deepEqual(input, [{ id: 'z', name: 'Z', models: [] }]);
});

test('arrow navigation wraps and Home/End jump, unknown keys leave focus alone', () => {
  assert.equal(nextItemIndex('ArrowDown', -1, 4), 0);
  assert.equal(nextItemIndex('ArrowDown', 0, 4), 1);
  assert.equal(nextItemIndex('ArrowDown', 3, 4), 0);
  assert.equal(nextItemIndex('ArrowUp', -1, 4), 3);
  assert.equal(nextItemIndex('ArrowUp', 0, 4), 3);
  assert.equal(nextItemIndex('ArrowUp', 2, 4), 1);
  assert.equal(nextItemIndex('Home', 2, 4), 0);
  assert.equal(nextItemIndex('End', 0, 4), 3);
  for (const key of ['Tab', 'Escape', 'ArrowLeft', ' ']) assert.equal(nextItemIndex(key, 1, 4), -1);
  assert.equal(nextItemIndex('ArrowDown', 0, 0), -1);
});

test('inside-event detection reads composedPath or falls back to contains', () => {
  const node = { contains(target) { return target === child; } };
  const child = {};
  assert.equal(isInsideEvent({ composedPath: () => [child, node] }, node), true);
  assert.equal(isInsideEvent({ nativeEvent: { composedPath: () => [child, node] }, target: child }, node), true);
  assert.equal(isInsideEvent({ composedPath: () => [child], target: child }, node), true);
  assert.equal(isInsideEvent({ composedPath: () => [{}], target: {} }, node), false);
  assert.equal(isInsideEvent(null, node), false);
  assert.equal(isInsideEvent({}, null), false);
});

test('sidebar structure: inherited theme, disclosure controls, resizable separator and radio-like menu items', () => {
  // 根节点不重复 .dsh-qmp，避免再次命中全局 inline-flex；主题变量从宿主面板继承。
  assert.match(src, /className: 'dsh-qmp-sidebar is-narrow'/);
  assert.match(src, /className: 'dsh-qmp-sidebar' \+ \(collapsed \? ' is-collapsed' : ''\) \+ \(resizing \? ' is-resizing' : ''\)/);
  assert.doesNotMatch(src, /className: 'dsh-qmp dsh-qmp-sidebar/);
  assert.match(src, /h\('aside', \{ ref: rootRef, 'data-qmp-sidebar': collapsed \? 'collapsed' : 'expanded'/);
  assert.match(src, /h\('nav', \{ className: 'dsh-qmp-side-nav', id: navId, 'aria-labelledby': headingId, onKeyDown: handleNavKeyDown \}/);
  assert.match(src, /role: 'separator', 'aria-orientation': 'vertical'/);
  assert.match(src, /'aria-valuemin': SIDEBAR_MIN_WIDTH, 'aria-valuemax': SIDEBAR_MAX_WIDTH, 'aria-valuenow': width/);
  assert.match(src, /tabIndex: collapsed \? -1 : 0/);
  assert.match(src, /'aria-expanded': flyoutOpen/);
  assert.match(src, /'aria-haspopup': 'menu'/);
  assert.match(src, /'data-qmp-flyout': 'open'/);
  assert.match(src, /role: isMenu \? 'menuitemradio' : undefined, 'aria-checked': isMenu \? active : undefined/);
  assert.match(src, /'aria-pressed': isMenu \? undefined : active/);
  assert.match(src, /role: 'menu'/);
  assert.match(src, /const tabIndex = isMenu \? \(active \|\| \(!activeExists && item\.key === firstKey\) \? 0 : -1\) : undefined;/);
  // 只用已约定键：旧键 qmp.channel / qmp.allChannels / qmp.favorites + 5 个新键。
  assert.deepEqual([...new Set(src.match(/qmp\.[a-zA-Z]+/g))].sort(), [
    'qmp.allChannels', 'qmp.channel', 'qmp.channels', 'qmp.channelsMenu', 'qmp.collapseSidebar',
    'qmp.expandSidebar', 'qmp.favorites', 'qmp.resizeSidebar',
  ]);
});

test('selected background is one sliding layer measured from the active item', () => {
  assert.match(src, /const top = el\.offsetTop, height = el\.offsetHeight;/);
  assert.match(src, /useLayoutEffect\(measure\);/);
  assert.match(src, /const observer = new RO\(measure\);\s*observer\.observe\(list\);/);
  assert.match(src, /'data-qmp-side-indicator': ''/);
  assert.match(src, /style: \{ height: indicator\.height, transform: 'translateY\(' \+ indicator\.top \+ 'px\)' \} \}/);
  assert.match(src, /ref: \(el\) => \{ if \(el\) itemRefs\.current\.set\(item\.key, el\); else itemRefs\.current\.delete\(item\.key\); \}/);
  assert.match(css, /\.dsh-qmp-sidebar \.dsh-qmp-side-indicator \{[\s\S]*?background: var\(--qmp-selected\);[\s\S]*?transition: transform 200ms cubic-bezier\(\.2, \.7, \.2, 1\), height 200ms cubic-bezier\(\.2, \.7, \.2, 1\);/);
  // 选中/悬停条目自身保持透明，否则会盖住滑动背景。
  assert.match(css, /\.dsh-qmp-sidebar \.dsh-qmp-side-item\[aria-pressed="true"\],[\s\S]*?\.dsh-qmp-sidebar \.dsh-qmp-side-item\[aria-checked="true"\]:hover \{[\s\S]*?background: transparent;/);
});

test('narrow mode watches the parent, auto-collapses to a floating menu and manages focus', () => {
  assert.match(src, /const parent = root && root\.parentElement;/);
  assert.match(src, /const next = isNarrowBody\(parent\.clientWidth\);/);
  assert.match(src, /observer\.observe\(parent\);/);
  assert.match(src, /if \(win\) \{ win\.addEventListener\('resize', measure\); return \(\) => win\.removeEventListener\('resize', measure\); \}/);
  assert.match(css, /\.dsh-qmp \.dsh-qmp-sidebar\.is-narrow \{\s*position: absolute;\s*inset-inline-start: 8px;\s*top: 12px;/);
  assert.match(css, /\.dsh-qmp-sidebar \.dsh-qmp-side-flyout \{[\s\S]*?width: 232px;[\s\S]*?max-width: calc\(100vw - 32px\);/);
  // 打开后聚焦当前条目；关闭/选择/Tab 后把焦点还给触发按钮。
  assert.match(src, /const target = menu\.querySelector\('\[data-qmp-active="true"\]'\) \|\| menu\.querySelector\('\[role="menuitemradio"\]'\);/);
  assert.match(src, /target\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(src, /if \(restoreFocus\) triggerRef\.current\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(src, /if \(typeof onChannel === 'function'\) onChannel\(item\.value\);\s*if \(narrow\) closeFlyout\(true\);/);
  assert.match(src, /if \(flyoutOpen\) closeFlyout\(true\);\s*else setFlyoutOpen\(true\);/);
  assert.match(src, /if \(event\.key === 'Tab'\) \{ event\.preventDefault\(\); closeFlyout\(true\); return; \}/);
  assert.match(src, /if \(event\.key !== 'ArrowDown' && event\.key !== 'ArrowUp'\) return;\s*event\.preventDefault\(\);\s*setFlyoutOpen\(true\);/);
});

test('Escape is consumed at window capture before the parent document capture while the flyout is open', () => {
  const block = src.slice(src.indexOf('// 浮层打开时先于主组件的 document capture'), src.indexOf('// 外部指针按下关闭菜单'));
  assert.match(block, /if \(!flyoutOpen \|\| !narrow\) return undefined;/);
  assert.match(block, /win\.addEventListener\('keydown', onKeyDown, true\);/);
  assert.match(block, /if \(event\.key !== 'Escape'\) return;/);
  assert.match(block, /event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*closeFlyout\(true\);/);
  assert.match(block, /return \(\) => win\.removeEventListener\('keydown', onKeyDown, true\);/);
  // 全组件只在浮层打开时注册这一处 keydown；内联导航和收折态不截获 Escape。
  assert.equal((src.match(/addEventListener\('keydown'/g) || []).length, 1);
  const menu = src.slice(src.indexOf('function handleMenuKeyDown(event)'), src.indexOf('if (narrow) {'));
  assert.match(menu, /if \(event\.key === 'Escape'\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); closeFlyout\(true\); return; \}/);
});

test('outside pointerdown dismisses without stealing the click; fallback Escape path also restores focus', () => {
  const block = src.slice(src.indexOf('// 外部指针按下关闭菜单'), src.indexOf('// 菜单打开后聚焦当前渠道'));
  assert.match(block, /doc\.addEventListener\('pointerdown', onPointerDown, true\);/);
  assert.match(block, /if \(isInsideEvent\(event, root\)\) return;/);
  assert.match(block, /const active = doc\.activeElement;\s*closeFlyout\(!!\(active && root\.contains\(active\)\)\);/);
  assert.match(block, /return \(\) => doc\.removeEventListener\('pointerdown', onPointerDown, true\);/);
  assert.match(src, /if \(narrow \|\| !flyoutOpen\) return;\s*setFlyoutOpen\(false\);/);
});

test('manual collapse smoothly preserves width and moves focus between disclosure buttons', () => {
  assert.match(src, /if \(!restoreToggleFocus\.current\) return;\s*restoreToggleFocus\.current = false;\s*\(collapsed \? expandRef\.current : collapseRef\.current\)\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(src, /function toggleCollapsed\(\) \{\s*restoreToggleFocus\.current = true;\s*setCollapsed\(value => !value\);\s*\}/);
  assert.match(src, /style: \{ width: \(collapsed \? SIDEBAR_RAIL_WIDTH : width\) \+ 'px' \} \}/);
  assert.match(src, /h\('div', \{ className: 'dsh-qmp-side-inner', style: widthStyle, 'aria-hidden': collapsed \}/);
  assert.match(src, /className: 'dsh-qmp-side-rail', 'aria-hidden': !collapsed/);
  assert.match(css, /transition: width 200ms cubic-bezier\(\.2, \.7, \.2, 1\);/);
  assert.match(css, /\.dsh-qmp-sidebar\.is-collapsed \.dsh-qmp-side-inner \{\s*opacity: 0;\s*visibility: hidden;\s*pointer-events: none;/);
  assert.match(css, /\.dsh-qmp-sidebar\.is-collapsed \.dsh-qmp-side-resizer \{ display: none; \}/);
});

test('drag resizing uses pointer capture, clamps live, resets on double click and cleans global state', () => {
  assert.match(src, /dragRef\.current = \{ pointerId: event\.pointerId, startX: event\.clientX, startWidth: width \};/);
  assert.match(src, /event\.currentTarget\.setPointerCapture\(event\.pointerId\)/);
  assert.match(src, /setWidth\(clampSidebarWidth\(drag\.startWidth \+ event\.clientX - drag\.startX\)\);/);
  assert.match(src, /onPointerDown: handleResizeStart, onPointerMove: handleResizeMove, onPointerUp: handleResizeEnd,/);
  assert.match(src, /onPointerCancel: handleResizeEnd, onLostPointerCapture: handleResizeEnd,/);
  assert.match(src, /target\.hasPointerCapture\(drag\.pointerId\)\) target\.releasePointerCapture\(drag\.pointerId\)/);
  assert.match(src, /onDoubleClick: \(\) => setWidth\(SIDEBAR_DEFAULT_WIDTH\)/);
  assert.match(src, /html\.classList\.add\('dsh-qmp-side-resizing'\);\s*return \(\) => html\.classList\.remove\('dsh-qmp-side-resizing'\);/);
  assert.match(css, /\.dsh-qmp-sidebar \.dsh-qmp-side-resizer \{[\s\S]*?width: 9px;[\s\S]*?cursor: col-resize;[\s\S]*?touch-action: none;/);
  assert.match(css, /\.dsh-qmp-side-resizing,\s*\.dsh-qmp-side-resizing \* \{\s*cursor: col-resize !important;\s*user-select: none !important;/);
});

test('theme reuses --qmp tokens only, with reduced-motion and forced-colors coverage', () => {
  for (const token of ['bg', 'fg', 'muted', 'border', 'accent', 'hover', 'selected']) {
    assert.ok(css.includes('var(--qmp-' + token + ')'), 'missing --qmp-' + token);
  }
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
  // 不把样式写到父级容器上：.dsh-qmp-wide-body 由主组件负责。
  assert.doesNotMatch(css, /\.dsh-qmp-wide-body/);
  assert.match(css, /@keyframes dsh-qmp-side-flyout-in/);
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'), css.indexOf('@media (forced-colors: active)'));
  for (const part of ['.dsh-qmp-sidebar', '.dsh-qmp-side-inner', '.dsh-qmp-side-rail', '.dsh-qmp-side-indicator',
    '.dsh-qmp-side-item', '.dsh-qmp-side-collapse', '.dsh-qmp-side-expand', '.dsh-qmp-side-trigger', '.dsh-qmp-side-flyout']) {
    assert.ok(reduced.includes(part), 'reduced-motion missing ' + part);
  }
  assert.match(reduced, /transition: none !important;/);
  assert.match(reduced, /animation: none !important;/);
  const forced = css.slice(css.indexOf('@media (forced-colors: active)'));
  assert.match(forced, /outline: 1px solid CanvasText;/);
  assert.match(forced, /outline: 1px solid Highlight;/);
});
