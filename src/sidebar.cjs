'use strict';

// 双视图左栏尺寸约定（CSS px）。组件内联控制宽度，CSS 只负责过渡与外观。
const SIDEBAR_DEFAULT_WIDTH = 190;
const SIDEBAR_MIN_WIDTH = 168;
const SIDEBAR_MAX_WIDTH = 280;
const SIDEBAR_RAIL_WIDTH = 44;
const SIDEBAR_NARROW_BREAKPOINT = 700;
const SIDEBAR_KEY_STEP = 16;
const SIDEBAR_KEY_STEP_LARGE = 32;

const SIDEBAR_ICONS = {
  all: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  star: 'M12 2l3 6.4 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-1Z',
  collapse: 'M14.5 6 8.5 12l6 6',
  expand: 'M9.5 6l6 6-6 6',
  menu: 'M4 6h16M4 12h16M4 18h10',
};

function clampSidebarWidth(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(value)));
}

// 分隔条的键盘模型：左右改宽，Home/End 到极值；其他键交还给页面滚动或焦点移动。
function sidebarWidthForKey(width, key, shiftKey) {
  const current = clampSidebarWidth(width);
  const step = shiftKey ? SIDEBAR_KEY_STEP_LARGE : SIDEBAR_KEY_STEP;
  if (key === 'ArrowLeft') return clampSidebarWidth(current - step);
  if (key === 'ArrowRight') return clampSidebarWidth(current + step);
  if (key === 'Home') return SIDEBAR_MIN_WIDTH;
  if (key === 'End') return SIDEBAR_MAX_WIDTH;
  return null;
}

// 由父容器（.dsh-qmp-wide-body）的实际内容宽度决定是否收为浮动菜单；未知宽度不误判。
function isNarrowBody(width) {
  return Number.isFinite(width) && width > 0 && width < SIDEBAR_NARROW_BREAKPOINT;
}

// 用前缀区分哨兵值与真实渠道 ID，避免名为 all/fav 的渠道和入口撞键。
function channelItemKey(id) { return 'channel:' + String(id); }
function channelSelectionKey(channel) {
  if (channel === null) return 'fav';
  if (channel === undefined || channel === '') return 'all';
  return channelItemKey(channel);
}

function countModels(channel) {
  return channel && Array.isArray(channel.models) ? channel.models.length : 0;
}

// 条目只描述渠道与计数；不持有模型数据或选择状态，点击时把原值交回 onChannel。
function buildChannelItems(channels, favoriteCount, t) {
  const list = Array.isArray(channels) ? channels : [];
  const label = (key) => (typeof t === 'function' ? t(key) : key);
  const stars = typeof favoriteCount === 'number' && Number.isFinite(favoriteCount)
    ? Math.max(0, Math.floor(favoriteCount)) : 0;
  const total = list.reduce((sum, channel) => sum + countModels(channel), 0);
  const allLabel = label('qmp.allChannels'), favoritesLabel = label('qmp.favorites');
  const items = [
    { type: 'item', key: 'fav', value: null, label: favoritesLabel, count: stars, icon: 'star', title: favoritesLabel },
    { type: 'divider', key: 'rule' },
    { type: 'item', key: 'all', value: '', label: allLabel, count: total, icon: 'all', title: allLabel },
  ];
  for (const channel of list) {
    if (!channel) continue;
    const id = channel.id;
    const name = typeof channel.name === 'string' && channel.name.trim() ? channel.name : String(id ?? '');
    const title = name !== String(id ?? '') && String(id ?? '') ? name + ' · ' + id : name;
    items.push({ type: 'item', key: channelItemKey(id), value: id, label: name,
      count: countModels(channel), icon: null, title });
  }
  return items;
}

function nextItemIndex(key, current, length) {
  if (!Number.isInteger(length) || length <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  const from = Number.isInteger(current) && current >= 0 && current < length ? current : -1;
  if (key === 'ArrowDown') return from < 0 ? 0 : (from + 1) % length;
  if (key === 'ArrowUp') return from < 0 ? length - 1 : (from - 1 + length) % length;
  return -1;
}

function isInsideEvent(event, node) {
  if (!event || !node) return false;
  const native = event.nativeEvent || event;
  const path = typeof native.composedPath === 'function' ? native.composedPath() : [];
  if (path.includes(node)) return true;
  return !!(event.target && typeof node.contains === 'function' && node.contains(event.target));
}

/** 宿主注入 React；只导出组件工厂，不引入第二份 React 或任何运行时依赖。 */
function createSidebar(React) {
  const { createElement: h, useState, useRef, useEffect, useLayoutEffect, useId } = React;

  function SidebarIcon({ name, filled }) {
    if (!name) return null;
    return h('span', { className: 'dsh-qmp-side-icon', 'aria-hidden': 'true' },
      h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', focusable: 'false' }, h('path', { d: SIDEBAR_ICONS[name] })));
  }

  // 内联导航与窄态浮层共用同一份结构；各自测量并滑动自己的选中背景。
  function ChannelList({ items, activeKey, firstKey, activeExists, onSelect, variant, t }) {
    const listRef = useRef(null), itemRefs = useRef(new Map());
    const [indicator, setIndicator] = useState(null);
    const measure = () => {
      const el = itemRefs.current.get(activeKey);
      if (!el) { setIndicator(null); return; }
      const top = el.offsetTop, height = el.offsetHeight;
      if (!height) { setIndicator(null); return; }
      setIndicator(prev => prev && prev.top === top && prev.height === height ? prev : { top, height });
    };
    // 每次提交后复核一次：渠道增删、宽度变化导致折行时，指示器都跟随真实几何。
    useLayoutEffect(measure);
    useLayoutEffect(() => {
      const active = itemRefs.current.get(activeKey);
      const scroll = active?.closest('.dsh-qmp-side-inner, .dsh-qmp-side-flyout');
      if (!scroll || scroll.scrollHeight <= scroll.clientHeight) return;
      const bounds = scroll.getBoundingClientRect(), item = active.getBoundingClientRect();
      if (item.top < bounds.top) scroll.scrollTop += item.top - bounds.top;
      else if (item.bottom > bounds.bottom) scroll.scrollTop += item.bottom - bounds.bottom;
    }, [activeKey]);
    useEffect(() => {
      const list = listRef.current;
      if (!list) return undefined;
      const win = list.ownerDocument && list.ownerDocument.defaultView;
      const RO = win && win.ResizeObserver;
      if (typeof RO !== 'function') return undefined;
      const observer = new RO(measure);
      observer.observe(list);
      return () => observer.disconnect();
    }, [activeKey]);
    const isMenu = variant === 'menu';
    function renderItem(item) {
        if (item.type === 'divider') {
          return h('div', { key: item.key, className: 'dsh-qmp-side-rule',
            role: isMenu ? 'separator' : undefined, 'aria-hidden': isMenu ? undefined : 'true' });
        }
        const active = item.key === activeKey;
        const tabIndex = isMenu ? (active || (!activeExists && item.key === firstKey) ? 0 : -1) : undefined;
        return h('button', {
          key: item.key, type: 'button', className: 'dsh-qmp-side-item', 'data-qmp-side-item': '',
          'data-qmp-side-key': item.key, 'data-qmp-active': active ? 'true' : undefined,
          'aria-pressed': isMenu ? undefined : active,
          role: isMenu ? 'menuitemradio' : undefined, 'aria-checked': isMenu ? active : undefined,
          tabIndex, title: item.title,
          ref: (el) => { if (el) itemRefs.current.set(item.key, el); else itemRefs.current.delete(item.key); },
          onClick: () => onSelect(item),
        },
        h(SidebarIcon, { name: item.icon, filled: active && item.key === 'fav' }),
        h('span', { className: 'dsh-qmp-side-label' }, item.label),
        (item.key === 'fav' || item.key === 'all') && h('span', { className: 'dsh-qmp-side-count' }, String(item.count)));
    }
    return h('div', { className: 'dsh-qmp-side-track', ref: listRef },
      indicator ? h('span', { className: 'dsh-qmp-side-indicator', 'data-qmp-side-indicator': '',
        'aria-hidden': 'true', style: { height: indicator.height, transform: 'translateY(' + indicator.top + 'px)' } }) : null,
      renderItem(items[0]), renderItem(items[1]),
      h('div', { role: 'group', 'aria-label': t('qmp.allChannels'), className: 'dsh-qmp-side-group' },
        renderItem(items[2]), h('div', { className: 'dsh-qmp-side-children' }, items.slice(3).map(renderItem))));
  }

  return function Sidebar(props) {
    const { channels = [], channel = '', onChannel, favoriteCount = 0, t } = props;
    const translate = typeof t === 'function' ? t : (key) => key;
    const [narrow, setNarrow] = useState(false);
    const [collapsed, setCollapsed] = useState(false);
    const [width, setWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
    const [resizing, setResizing] = useState(false);
    const [flyoutOpen, setFlyoutOpen] = useState(false);
    const rootRef = useRef(null), triggerRef = useRef(null), menuRef = useRef(null);
    const collapseRef = useRef(null), expandRef = useRef(null);
    const dragRef = useRef(null), narrowRef = useRef(false);
    const restoreToggleFocus = useRef(false), pendingModeFocus = useRef(null);
    const uid = useId();
    const headingId = uid + '-side-heading', navId = uid + '-side-nav', menuId = uid + '-side-menu';
    const items = buildChannelItems(channels, favoriteCount, translate);
    const activeKey = channelSelectionKey(channel);
    const activeExists = items.some(item => item.type === 'item' && item.key === activeKey);
    const firstKey = items.find(item => item.type === 'item')?.key;

    // 观察父容器实际宽度：窄窗自动切换为浮动触发按钮，回到宽态时沿用原宽度与收折状态。
    useLayoutEffect(() => {
      const root = rootRef.current;
      const parent = root && root.parentElement;
      if (!root || !parent) return undefined;
      const win = root.ownerDocument && root.ownerDocument.defaultView;
      const measure = () => {
        const next = isNarrowBody(parent.clientWidth);
        if (next === narrowRef.current) return;
        const active = root.ownerDocument.activeElement;
        if (active && root.contains(active)) pendingModeFocus.current = next ? 'trigger' : 'sidebar';
        if (next) {
          dragRef.current = null;
          setResizing(false);
        }
        narrowRef.current = next;
        setNarrow(next);
      };
      measure();
      const RO = win && win.ResizeObserver;
      if (typeof RO === 'function') {
        const observer = new RO(measure);
        observer.observe(parent);
        return () => observer.disconnect();
      }
      if (win) { win.addEventListener('resize', measure); return () => win.removeEventListener('resize', measure); }
      return undefined;
    }, []);

    // 呼吸点：布局切换若带走了焦点，落到新形态里语义相同的控件上。
    useLayoutEffect(() => {
      const pending = pendingModeFocus.current;
      if (!pending) return;
      pendingModeFocus.current = null;
      const root = rootRef.current;
      if (!root) return;
      if (pending === 'trigger') { triggerRef.current?.focus({ preventScroll: true }); return; }
      const target = collapsed ? expandRef.current
        : (root.querySelector('[data-qmp-active="true"]') || root.querySelector('[data-qmp-side-item]'));
      (target || collapseRef.current)?.focus({ preventScroll: true });
    }, [narrow]);

    // 手动收折：原宽度保留，焦点移到当前可见的切换按钮。
    useLayoutEffect(() => {
      if (!restoreToggleFocus.current) return;
      restoreToggleFocus.current = false;
      (collapsed ? expandRef.current : collapseRef.current)?.focus({ preventScroll: true });
    }, [collapsed]);

    useEffect(() => {
      if (narrow || !flyoutOpen) return;
      setFlyoutOpen(false);
    }, [narrow, flyoutOpen]);

    // 浮层打开时先于主组件的 document capture 收下 Escape，只关浮层并把焦点还给触发按钮。
    useEffect(() => {
      if (!flyoutOpen || !narrow) return undefined;
      const root = rootRef.current;
      const win = root && root.ownerDocument && root.ownerDocument.defaultView;
      if (!win) return undefined;
      const onKeyDown = (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeFlyout(true);
      };
      win.addEventListener('keydown', onKeyDown, true);
      return () => win.removeEventListener('keydown', onKeyDown, true);
    }, [flyoutOpen, narrow]);

    // 外部指针按下关闭菜单；若焦点原本在菜单里，先交给触发按钮，再让本次点击的默认聚焦继续。
    useEffect(() => {
      if (!flyoutOpen || !narrow) return undefined;
      const root = rootRef.current;
      const doc = root && root.ownerDocument;
      if (!doc) return undefined;
      const onPointerDown = (event) => {
        if (isInsideEvent(event, root)) return;
        const active = doc.activeElement;
        closeFlyout(!!(active && root.contains(active)));
      };
      doc.addEventListener('pointerdown', onPointerDown, true);
      return () => doc.removeEventListener('pointerdown', onPointerDown, true);
    }, [flyoutOpen, narrow]);

    // 菜单打开后聚焦当前渠道；无当前项时落在第一项。
    useLayoutEffect(() => {
      if (!flyoutOpen || !narrow) return;
      const menu = menuRef.current;
      if (!menu) return;
      const target = menu.querySelector('[data-qmp-active="true"]') || menu.querySelector('[role="menuitemradio"]');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    }, [flyoutOpen, narrow]);

    // 拖宽期间禁止全页选中文本，并显示统一的调整列宽光标；卸载时恢复。
    useEffect(() => {
      if (!resizing) return undefined;
      const root = rootRef.current;
      const html = root && root.ownerDocument && root.ownerDocument.documentElement;
      if (!html) return undefined;
      html.classList.add('dsh-qmp-side-resizing');
      return () => html.classList.remove('dsh-qmp-side-resizing');
    }, [resizing]);

    function closeFlyout(restoreFocus) {
      setFlyoutOpen(false);
      if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
    }
    function toggleFlyout() {
      if (flyoutOpen) closeFlyout(true);
      else setFlyoutOpen(true);
    }
    function handleSelect(item) {
      if (typeof onChannel === 'function') onChannel(item.value);
      if (narrow) closeFlyout(true);
    }
    function toggleCollapsed() {
      restoreToggleFocus.current = true;
      setCollapsed(value => !value);
    }
    function handleResizeStart(event) {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      if (typeof event.currentTarget.focus === 'function') event.currentTarget.focus({ preventScroll: true });
      dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
      if (typeof event.currentTarget.setPointerCapture === 'function') event.currentTarget.setPointerCapture(event.pointerId);
      setResizing(true);
    }
    function handleResizeMove(event) {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      setWidth(clampSidebarWidth(drag.startWidth + event.clientX - drag.startX));
    }
    function handleResizeEnd(event) {
      const drag = dragRef.current;
      if (!drag || (event && event.pointerId !== undefined && drag.pointerId !== event.pointerId)) return;
      dragRef.current = null;
      setResizing(false);
      const target = event && event.currentTarget;
      if (target && typeof target.hasPointerCapture === 'function' && typeof target.releasePointerCapture === 'function' &&
        target.hasPointerCapture(drag.pointerId)) target.releasePointerCapture(drag.pointerId);
    }
    function handleResizerKeyDown(event) {
      const next = sidebarWidthForKey(width, event.key, event.shiftKey);
      if (next === null) return;
      event.preventDefault();
      setWidth(next);
    }
    function handleTriggerKeyDown(event) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      setFlyoutOpen(true);
    }
    function moveFocus(event, selector) {
      const scope = event.currentTarget;
      const controls = Array.from(scope.querySelectorAll(selector));
      const index = controls.indexOf(scope.ownerDocument.activeElement);
      const next = nextItemIndex(event.key, index, controls.length);
      if (next < 0) return false;
      event.preventDefault();
      controls[next].focus({ preventScroll: true });
      controls[next].scrollIntoView({ block: 'nearest' });
      return true;
    }
    function handleNavKeyDown(event) { moveFocus(event, '[data-qmp-side-item]'); }
    function handleMenuKeyDown(event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFlyout(true); return; }
      if (event.key === 'Tab') { event.preventDefault(); closeFlyout(true); return; }
      moveFocus(event, '[role="menuitemradio"]');
    }

    if (narrow) {
      return h('aside', { className: 'dsh-qmp-sidebar is-narrow', ref: rootRef, 'data-qmp-sidebar': 'floating' },
        h('button', { type: 'button', className: 'dsh-qmp-side-trigger', ref: triggerRef,
          'aria-haspopup': 'menu', 'aria-expanded': flyoutOpen, 'aria-controls': flyoutOpen ? menuId : undefined,
          'aria-label': translate('qmp.channelsMenu'), title: translate('qmp.channelsMenu'),
          onClick: toggleFlyout, onKeyDown: handleTriggerKeyDown },
          h(SidebarIcon, { name: 'menu' })),
        flyoutOpen ? h('div', { className: 'dsh-qmp-side-flyout', id: menuId, ref: menuRef, role: 'menu',
          'aria-label': translate('qmp.channel'), 'data-qmp-flyout': 'open', onKeyDown: handleMenuKeyDown },
          h(ChannelList, { items, activeKey, firstKey, activeExists, onSelect: handleSelect, variant: 'menu', t: translate })) : null);
    }

    const widthStyle = { width: width + 'px' };
    return h('aside', { ref: rootRef, 'data-qmp-sidebar': collapsed ? 'collapsed' : 'expanded',
      className: 'dsh-qmp-sidebar' + (collapsed ? ' is-collapsed' : '') + (resizing ? ' is-resizing' : ''),
      style: { width: (collapsed ? SIDEBAR_RAIL_WIDTH : width) + 'px' } },
        h('div', { className: 'dsh-qmp-side-inner', style: widthStyle, 'aria-hidden': collapsed },
        h('div', { className: 'dsh-qmp-side-head' },
          h('span', { className: 'dsh-qmp-side-caption', id: headingId }, translate('qmp.channels')),
          h('button', { type: 'button', className: 'dsh-qmp-side-collapse', ref: collapseRef,
            'aria-label': translate('qmp.collapseSidebar'), title: translate('qmp.collapseSidebar'),
            'aria-expanded': true, 'aria-controls': navId, onClick: toggleCollapsed },
            h(SidebarIcon, { name: 'collapse' }))),
        h('nav', { className: 'dsh-qmp-side-nav', id: navId, 'aria-labelledby': headingId, onKeyDown: handleNavKeyDown },
          h(ChannelList, { items, activeKey, firstKey, activeExists, onSelect: handleSelect, variant: 'nav', t: translate }))),
      h('div', { className: 'dsh-qmp-side-rail', 'aria-hidden': !collapsed },
        h('button', { type: 'button', className: 'dsh-qmp-side-expand', ref: expandRef,
          'aria-label': translate('qmp.expandSidebar'), title: translate('qmp.expandSidebar'),
          'aria-expanded': false, 'aria-controls': navId, tabIndex: collapsed ? 0 : -1, onClick: toggleCollapsed },
          h(SidebarIcon, { name: 'expand' })),
        h('span', { className: 'dsh-qmp-side-rail-label', 'aria-hidden': 'true' }, translate('qmp.channels'))),
      h('div', { className: 'dsh-qmp-side-resizer', role: 'separator', 'aria-orientation': 'vertical',
        'aria-label': translate('qmp.resizeSidebar'), title: translate('qmp.resizeSidebar'),
        'aria-valuemin': SIDEBAR_MIN_WIDTH, 'aria-valuemax': SIDEBAR_MAX_WIDTH, 'aria-valuenow': width,
        'aria-controls': navId, tabIndex: collapsed ? -1 : 0,
        onPointerDown: handleResizeStart, onPointerMove: handleResizeMove, onPointerUp: handleResizeEnd,
        onPointerCancel: handleResizeEnd, onLostPointerCapture: handleResizeEnd,
        onKeyDown: handleResizerKeyDown, onDoubleClick: () => setWidth(SIDEBAR_DEFAULT_WIDTH) }));
  };
}

module.exports = {
  createSidebar, SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_RAIL_WIDTH,
  SIDEBAR_NARROW_BREAKPOINT, SIDEBAR_KEY_STEP, SIDEBAR_KEY_STEP_LARGE, SIDEBAR_ICONS,
  clampSidebarWidth, sidebarWidthForKey, isNarrowBody, channelItemKey, channelSelectionKey,
  buildChannelItems, nextItemIndex, isInsideEvent,
};
