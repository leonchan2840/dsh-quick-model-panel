'use strict';

// 双栏优先贴近入口；窗口虽够宽但会把主层挪远时，改用同位二级层。
function horizontalLayout(viewport, anchor, expanded) {
  const width = Math.max(1, Math.min(340, viewport - 16));
  const twoColumns = viewport >= 16 + width + 8 + 340;
  const twoColumnLeft = Math.max(8, Math.min(anchor, viewport - width - 8 - 340 - 8));
  // 仅因理论上放得下，不应将入口右侧的主面板硬挪走超过一整栏。
  const side = expanded && twoColumns && anchor - twoColumnLeft <= width ? 'right' : 'inside';
  return { width, side, left: side === 'right' ? twoColumnLeft : Math.max(8, Math.min(anchor, viewport - width - 8)) };
}

// 打开前预留双栏宽；右侧完整目录保留独立视口预算，不随主层收藏内容变化。
// 主层的自然高度和屏幕边缘定位另由 primaryGeometry 处理。
function panelLayout(viewport, anchor) {
  const { width, left, side } = horizontalLayout(viewport.width, anchor.left, true);
  const above = anchor.top >= Math.min(360, viewport.height * 0.55);
  const edge = above ? viewport.height - anchor.top + 8 : anchor.bottom + 8;
  const maxHeight = Math.max(1, viewport.height - edge - 8);
  const height = Math.min(560, maxHeight);
  const top = above ? viewport.height - edge - height : edge;
  return { width, left, side, top, height, above, edge, maxHeight };
}
// 只固定靠近入口的一边，让浏览器在同一帧按内容向另一边伸缩。
function primaryGeometry(position) {
  if (!position) return {};
  return { [position.above ? 'bottom' : 'top']: position.edge, maxHeight: position.maxHeight };
}
function settingsGeometry(position) {
  if (!position) return { visibility: 'hidden' };
  const { side, width, left, above, edge, maxHeight } = position;
  if (side === 'inside') return { position: 'fixed', left, width, ...primaryGeometry(position) };
  // 以主面板为定位容器，始终从齿轮所在的顶边展开。向上弹出时可利用主面板下方的余量。
  return { position: 'absolute', top: 0, left: width + 8, width,
    maxHeight: above ? `calc(100% + ${edge - 8}px)` : maxHeight };
}
function sameLayout(a, b) {
  return !!a && Object.keys(b).every((key) => a[key] === b[key]);
}
function containsEvent(event, roots) {
  const native = event.nativeEvent || event;
  const path = typeof native.composedPath === 'function' ? native.composedPath() : [];
  return roots.some((root) => root && (path.includes(root) ||
    (event.target && typeof event.target.nodeType === 'number' && typeof root.contains === 'function' && root.contains(event.target))));
}
// 只隔离鼠标/指针的冒泡，不 preventDefault：按钮、输入、range 与键盘保持原生行为。
function stopComposerEvent(event) { event.stopPropagation(); }
function remoteBlocked(locked, pending, busy) { return !!(locked || pending || busy); }
// 同名原生 radio 组只有选中的一项进入 Tab 顺序；聚焦陷阱不可把其余项当作末尾。
function tabStops(elements) {
  const chosen = new Map();
  for (const el of elements) if (el.type === 'radio' && el.name && (el.checked || !chosen.has(el.name))) chosen.set(el.name, el);
  return elements.filter(el => el.type !== 'radio' || !el.name || chosen.get(el.name) === el);
}
function unstarredCurrent(current, models, favorites) {
  if (!current?.provider || !current.model) return null;
  const matches = m => m.provider === current.provider && m.id === current.model;
  if (favorites.some(matches)) return null;
  return models.find(matches) || { provider: current.provider, id: current.model, name: current.model, missing: true };
}

// 保留渠道原始顺序与准确 ID；同名渠道不能合并，搜索结果也仍按渠道呈现。
function groupChannels(models) {
  const groups = new Map();
  for (const model of models) {
    if (!groups.has(model.provider)) groups.set(model.provider, { id: model.provider, name: model.providerName || model.provider, models: [] });
    groups.get(model.provider).models.push(model);
  }
  return [...groups.values()];
}
// 行副标题与替换候选共享渠道说明；同名渠道仍显示准确 ID，避免替换错收藏。
function providerLabel(model) {
  return model.providerName && model.providerName !== model.provider
    ? model.providerName + ' · ' + model.provider : model.provider;
}
// 入口摘要只读宿主已生效的档位；不能用滑块 preview，把尚未提交/失败的调整显示成已生效。
function triggerSummary(modelName, levels, effortIndex, emptyLabel, savedEffort, provider, retainedLabel) {
  const hasModel = typeof modelName === 'string' && modelName.length > 0;
  const model = hasModel ? modelName : emptyLabel;
  // 目录更新可能移除历史档位。显示当前值时保留它的 ID，不能拿“切模型时回退”冒充已生效默认档。
  const saved = hasModel && (levels.length > 0 || retainedLabel) && typeof savedEffort === 'string' && savedEffort.trim() ? savedEffort : undefined;
  const level = saved !== undefined ? levels.find(item => item.id === saved)
    : hasModel && Number.isInteger(effortIndex) && effortIndex >= 0 ? levels[effortIndex] : undefined;
  const effort = typeof level?.label === 'string' ? level.label : saved ? retainedLabel || saved : '';
  const channel = hasModel && provider ? provider : '';
  return { model, effort, channel, text: [channel, model, effort].filter(Boolean).join(' · ') };
}
function favoriteDrop(y, rows) {
  if (!rows.length) return null;
  const row = rows.find(r => y < r.bottom) || rows[rows.length - 1];
  return { key: row.key, edge: y < (row.top + row.bottom) / 2 ? 'before' : 'after' };
}

// 顶部保留「全部渠道」，到底时短分组即使无法贴顶也能选中。
function visibleChannel(sections, scrollTop, remaining) {
  if (!sections.length || scrollTop <= 1) return '';
  if (remaining <= 1) return sections[sections.length - 1].id;
  let active = sections[0].id;
  for (const section of sections) {
    if (section.top > 48) break;
    active = section.id;
  }
  return active;
}

/** Host owns persistence, locale lookup, CSS injection and key={sessionId}. */
function createView(React, createPortal, { createExpanded, createSidebar, channelModels, Five }) {
  const { icon, ModelEffort, ChannelSection, WideBody } = createExpanded(React, createSidebar(React), Five);
  const { createElement: h, useState, useRef, useEffect, useLayoutEffect, useId, useMemo } = React;
  const pairKey = (m) => JSON.stringify([m.provider, m.id]);
  const same = (a, b) => !!a && !!b && a.provider === b.provider && a.id === b.id;
  const focusable = 'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]';

  return function QuickPanel(props) {
    const { modelName, models = [], current, favs = [], onStar, onSelect, levels = [], effortIndex,
      onEffort, onMove, maxFavorites, teamNode, settingsNode, locked, pending, loading, error, reload, t, onOpen } = props;
    const [open, setOpen] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [wide, setWide] = useState(false);
    const expandRef = useRef(null), resultsRef = useRef(null);
    const [notice, setNotice] = useState('');
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [channel, setChannel] = useState('');
    const [jump, setJump] = useState(null);
    const pinnedScroll = useRef(null);
    const [drag, setDrag] = useState(null);
    const [orderNotice, setOrderNotice] = useState('');
    const dragRef = useRef(null), dragFrame = useRef(null);
    const [replacement, setReplacement] = useState(null);
    // 仅拖动或提交中显示临时档位；空闲时始终读当前会话，不再复制一份已保存值。
    const [preview, setPreview] = useState(null);
    const [busy, setBusy] = useState(false);
    const [localError, setLocalError] = useState(false);
    const [position, setPosition] = useState(null);
    const rootRef = useRef(null), triggerRef = useRef(null), panelRef = useRef(null);
    const searchRef = useRef(null), searchButtonRef = useRef(null), inputRef = useRef(null);
    const settingsRef = useRef(null), settingsButtonRef = useRef(null);
    const mounted = useRef(false), inFlight = useRef(false), previewRef = useRef(null);
    const openRef = useRef(false), searchOpenRef = useRef(false), settingsOpenRef = useRef(false), searchEpoch = useRef(0);
    const latest = useRef(props); latest.current = props;
    // 档位 ID 属于提供方，不假定其不含分隔符；二义签名会漏掉目录变更。
    const levelSignature = JSON.stringify(levels.map(level => [level.id, level.disabled]));
    const roots = () => [rootRef.current, panelRef.current, searchRef.current, settingsRef.current];
    const isolation = { onPointerDown: stopComposerEvent, onMouseDown: stopComposerEvent, onClick: stopComposerEvent,
      'data-composer-overlay': true };
    const uid = useId();
    const panelId = uid + '-panel', searchId = uid + '-search', settingsId = uid + '-settings', effortId = uid + '-effort';
    const translate = (key) => t('qmp.' + key);
    const favoritePairs = favs.filter((m, i, all) => all.findIndex((x) => same(x, m)) === i).slice(0, maxFavorites);
    const favoriteModels = favoritePairs.map((pair) => models.find((m) => same(m, pair)) || { ...pair, name: pair.id, missing: true });
    const currentExtra = unstarredCurrent(current, models, favoritePairs);
    const disabled = remoteBlocked(locked, pending, busy);
    const validEffort = levels.length > 0 && (!!levels[effortIndex] || !!props.retainedLabel);
    const trigger = triggerSummary(modelName, levels, effortIndex, translate('chooseModel'), current?.reasoningEffort, current?.provider, props.retainedLabel);
    const safePreview = preview !== null && levels[preview] ? preview : effortIndex;
    const inherited = preview === null && props.effortInherited;
    const effortLabel = (inherited ? props.effortDefault : undefined) ?? levels[safePreview]?.label ?? props.retainedLabel ?? props.effortNotice ?? translate('noEffort');
    const normalizedQuery = useMemo(() => query.trim().toLocaleLowerCase(), [query]);
    const channels = useMemo(() => groupChannels(models), [models]);
    // 宽版渠道是目录锚点，不是过滤条件。滚动高亮不能反过来重建列表。
    const scope = wide && channel !== null ? '' : channel;
    const filtered = useMemo(() => searchOpen ? channelModels(models, scope, favs, normalizedQuery) : [],
      [models, normalizedQuery, searchOpen, scope, favs]);
    const groups = useMemo(() => groupChannels(filtered), [filtered]);
    useLayoutEffect(() => {
      pinnedScroll.current = null;
      if (resultsRef.current) resultsRef.current.scrollTop = 0;
    }, [scope, normalizedQuery, wide]);
    function navigateChannel(id) {
      if (id && !groups.some(g => g.id === id)) setQuery('');
      setChannel(id); setJump({ id });
    }
    useLayoutEffect(() => {
      const list = resultsRef.current;
      if (!wide || !jump || !list) return;
      const index = groups.findIndex(g => g.id === jump.id);
      const section = index < 0 ? null : list.children[index];
      list.scrollTop = section ? list.scrollTop + section.getBoundingClientRect().top - list.getBoundingClientRect().top : 0;
      pinnedScroll.current = list.scrollTop;
    }, [jump, wide]);
    function followChannel(event) {
      const list = event.currentTarget;
      if (channel === null || list.scrollTop === pinnedScroll.current) return;
      pinnedScroll.current = null;
      const top = list.getBoundingClientRect().top;
      const sections = groups.map((g, i) => ({ id: g.id, top: list.children[i].getBoundingClientRect().top - top }));
      setChannel(visibleChannel(sections, list.scrollTop, list.scrollHeight - list.clientHeight - list.scrollTop));
    }
    useEffect(() => { if (channel && !channels.some(g => g.id === channel)) setChannel(''); }, [channels, channel]);

    // 取消、松手和卸载共用资源回收；卸载路径不再调用 setState。
    function clearDrag() {
      const state = dragRef.current;
      if (dragFrame.current !== null) state?.win.cancelAnimationFrame(dragFrame.current);
      dragFrame.current = null; dragRef.current = null;
      if (state?.handle.hasPointerCapture?.(state.pointerId)) state.handle.releasePointerCapture(state.pointerId);
    }
    function cancelDrag() { clearDrag(); setDrag(null); }
    function moveFavorite(source, target, edge) {
      try {
        const ok = latest.current.onMove(source, target, edge);
        setLocalError(!ok);
        if (ok) setOrderNotice(source.name || source.id);
      } catch (_) { setLocalError(true); }
    }
    function dragTarget(state, scroll) {
      const panel = panelRef.current, scroller = panel?.querySelector('.dsh-qmp-favorites');
      if (!panel || !scroller) return null;
      // 小窗只收藏区滚动；拖动落点与自动滚动边界也必须跟随收藏区，而不是底部设置。
      const bounds = scroller.getBoundingClientRect();
      if (state.x < bounds.left || state.x > bounds.right || state.y < bounds.top || state.y > bounds.bottom) return null;
      if (scroll) {
        if (state.y < bounds.top + 32) scroller.scrollTop -= 8;
        else if (state.y > bounds.bottom - 32) scroller.scrollTop += 8;
      }
      const rows = Array.from(panel.querySelectorAll('[data-favorite-key]')).map(el => {
        const r = el.getBoundingClientRect();
        return { key: el.dataset.favoriteKey, top: r.top, bottom: r.bottom };
      });
      return favoriteDrop(state.y, rows);
    }
    function tickDrag() {
      dragFrame.current = null;
      const state = dragRef.current;
      if (!state || !state.started) return;
      if (!state.handle.isConnected || !latest.current.favs.some(m => same(m, state.model))) { cancelDrag(); return; }
      const target = dragTarget(state, true);
      state.target = target;
      const next = { source: pairKey(state.model), target: target?.key, edge: target?.edge };
      setDrag(previous => sameLayout(previous, next) ? previous : next);
      dragFrame.current = state.win.requestAnimationFrame(tickDrag);
    }
    function startDrag(event, model) {
      if (event.button !== 0 || !onMove || favoritePairs.length < 2) return;
      event.preventDefault(); event.stopPropagation();
      cancelDrag();
      const handle = event.currentTarget;
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(event.pointerId);
      dragRef.current = { model, pointerId: event.pointerId, handle, win: handle.ownerDocument.defaultView,
        x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, started: false };
      setOrderNotice('');
    }
    function updateDrag(event) {
      const state = dragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      state.x = event.clientX; state.y = event.clientY;
      if (!state.started && Math.hypot(state.x - state.startX, state.y - state.startY) >= 5) state.started = true;
      if (state.started && dragFrame.current === null) dragFrame.current = state.win.requestAnimationFrame(tickDrag);
    }
    function finishDrag(event) {
      const state = dragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      state.x = event.clientX; state.y = event.clientY;
      const target = state.started ? dragTarget(state, false) : null;
      cancelDrag();
      if (target && target.key !== pairKey(state.model)) {
        const pair = latest.current.favs.find(m => pairKey(m) === target.key);
        if (pair) moveFavorite(state.model, pair, target.edge);
      }
    }
    function keyboardMove(event, model) {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      // 指针排序尚未提交时，方向键不能绕过松手/Esc 规则提前写入。
      if (dragRef.current) return;
      const index = favoriteModels.findIndex(m => same(m, model));
      const destination = event.key === 'Home' ? 0 : event.key === 'End' ? favoriteModels.length - 1 :
        index + (event.key === 'ArrowUp' ? -1 : 1);
      const target = favoriteModels[destination];
      if (target && index !== destination) moveFavorite(model, target, destination < index ? 'before' : 'after');
    }
    // 其他窗口取消正在拖动的收藏时，旧手柄可能收不到 lostpointercapture。
    useEffect(() => {
      const state = dragRef.current;
      if (state && (!state.handle.isConnected || !favs.some(m => same(m, state.model)))) cancelDrag();
    }, [favs]);
    // 指针捕获只发生于独立手柄；跨会话卸载和取消都不得落盘。
    useEffect(() => clearDrag, []);

    function closeSearch() {
      searchEpoch.current++;
      searchOpenRef.current = false;
      setSearchOpen(false); setReplacement(null); setWide(false); setNotice('');
      setJump(null); setChannel(previous => previous === null || previousSide.current === 'wide' ? '' : previous);
    }
    function closeSettings(restore) {
      settingsOpenRef.current = false; setSettingsOpen(false);
      if (restore) settingsButtonRef.current?.focus({ preventScroll: true });
    }
    function closePanel(restore) {
      openRef.current = false;
      cancelDrag(); setOpen(false); setPosition(null); closeSearch(); closeSettings(false); setQuery(''); setChannel('');
      // 文档监听器只在打开时安装，不能在这里写回打开时捕获的旧档位。
      if (previewRef.current !== null) cancelDraft();
      if (restore && triggerRef.current) triggerRef.current.focus({ preventScroll: true });
    }
    function showSearch(expanded = false) {
      searchEpoch.current++;
      setWide(expanded); setNotice('');
      if (expanded) {
        if (!searchOpenRef.current) { setChannel(''); setQuery(''); }
        setJump({ id: searchOpenRef.current ? channel : '' });
      } else setJump(null);
      closeSettings(false); cancelDrag(); searchOpenRef.current = true; setSearchOpen(true); setReplacement(null);
    }
    function showSettings() {
      closeSearch(); cancelDrag(); settingsOpenRef.current = true; setSettingsOpen(true);
    }
    // 父级以 sessionId 为 key 重挂载；异步完成后不可更新已卸载会话或重开浮层。
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    useLayoutEffect(() => {
      // 宿主切换模型或档位后同帧丢弃旧草稿，避免旧滑块闪现或跨模型提交。
      cancelDraft();
    }, [effortIndex, current && current.provider, current && current.model, levelSignature]);
    useLayoutEffect(() => {
      if (!open) return undefined;
      const doc = rootRef.current.ownerDocument;
      const win = doc.defaultView;
      let frame = null;
      const layout = () => {
        frame = null;
        const anchor = triggerRef.current.getBoundingClientRect();
        const next = panelLayout({ width: win.innerWidth, height: win.innerHeight }, anchor);
        setPosition((previous) => sameLayout(previous, next) ? previous : next);
      };
      const schedule = (event) => {
        // capture scroll 会收到 results/primary 自己的滚动，它们并不移动触发器。
        if (event && containsEvent(event, roots())) return;
        if (frame === null) frame = win.requestAnimationFrame(layout);
      };
      layout();
      const outside = (event) => {
        if (!containsEvent(event, roots())) closePanel(false);
      };
      const escape = (event) => {
        if (event.key !== 'Escape' || !containsEvent(event, roots())) return;
        event.preventDefault(); event.stopPropagation();
        if (dragRef.current) cancelDrag(); else if (searchOpenRef.current) closeSearch(); else if (settingsOpenRef.current) closeSettings(true); else closePanel(true);
      };
      doc.addEventListener('pointerdown', outside, true);
      doc.addEventListener('keydown', escape, true);
      win.addEventListener('resize', schedule);
      win.addEventListener('scroll', schedule, true);
      return () => {
        doc.removeEventListener('pointerdown', outside, true);
        doc.removeEventListener('keydown', escape, true);
        win.removeEventListener('resize', schedule);
        win.removeEventListener('scroll', schedule, true);
        if (frame !== null) win.cancelAnimationFrame(frame);
      };
    }, [open]);
    const primary = primaryGeometry(position);
    const panelReady = !!position;
    const replaceFirst = useRef(null), replaceTrigger = useRef(null), previousSide = useRef('');
    useEffect(() => {
      // 等入口定位完成再交接焦点；普通内容增高不能再次抢走当前控件焦点。
      if (!open || !panelReady) { previousSide.current = ''; return; }
      const side = wide ? 'wide' : searchOpen ? 'search' : settingsOpen ? 'settings' : '';
      if (searchOpen) inputRef.current?.focus({ preventScroll: true });
      else if (side === 'settings') settingsRef.current?.focus({ preventScroll: true });
      else if (previousSide.current === 'wide') expandRef.current?.focus({ preventScroll: true });
      else if (previousSide.current === 'search') searchButtonRef.current?.focus({ preventScroll: true });
      else if (previousSide.current === 'settings') settingsButtonRef.current?.focus({ preventScroll: true });
      else panelRef.current?.focus({ preventScroll: true });
      previousSide.current = side;
    }, [open, searchOpen, settingsOpen, panelReady, wide]);
    useEffect(() => { if (replacement) replaceFirst.current?.focus({ preventScroll: true }); }, [replacement]);
    function leaveReplacement() {
      setReplacement(null);
      if (replaceTrigger.current?.isConnected) replaceTrigger.current.focus({ preventScroll: true });
    }

    async function run(action, success) {
      if (remoteBlocked(latest.current.locked, latest.current.pending, inFlight.current)) return;
      inFlight.current = true; setBusy(true); setLocalError(false);
      try {
        const ok = await action();
        if (mounted.current) {
          if (ok === true) { if (success) success(); }
          else setLocalError(true);
        }
        return ok === true;
      } catch (_) {
        if (mounted.current) setLocalError(true);
        return false;
      } finally {
        inFlight.current = false;
        if (mounted.current) setBusy(false);
      }
    }
    function select(model) {
      const requestEpoch = searchEpoch.current;
      run(() => onSelect(model), () => {
        if (wide && requestEpoch === searchEpoch.current) setNotice(model.name);
      });
    }
    const saveDepth = React.useCallback(function saveDepth(model, levelId) {
      // 偏好写入是同步本地操作，不触发全局 busy，也不改变当前会话。
      latest.current.onModelEffort(model, levelId);
    }, []);
    const removedFavoriteFocus = useRef(null);
    useLayoutEffect(() => {
      const active = removedFavoriteFocus.current;
      if (!active) return;
      removedFavoriteFocus.current = null;
      // 只在星标变化导致焦点所在行卸载时恢复，普通搜索结果不抢焦点。
      if (!active.isConnected) (wide ? inputRef : searchButtonRef).current?.focus({ preventScroll: true });
    }, [favs]);
    function star(model, replacePair, origin) {
      // 收藏是本地设置，不与模型/团队远端 pending 或会话锁互锁。
      setLocalError(false);
      if (!favoritePairs.some((f) => same(f, model)) && favoritePairs.length >= maxFavorites && !replacePair) {
        replaceTrigger.current = panelRef.current?.ownerDocument.activeElement;
        setReplacement(model); return;
      }
      if (origin && (!origin.nested || (wide && channel === null))) {
        const active = origin.row?.ownerDocument.activeElement;
        if (active && origin.row.contains(active)) removedFavoriteFocus.current = active;
      }
      try {
        const result = onStar(model, replacePair);
        if (result === false) removedFavoriteFocus.current = null;
        if (replacement && result !== false) leaveReplacement();
      }
      catch (_) { removedFavoriteFocus.current = null; setLocalError(true); }
    }
    function setDraft(value) {
      if (disabled) return;
      previewRef.current = value; setPreview(value);
    }
    function cancelDraft() {
      previewRef.current = null; setPreview(null);
    }
    function commitDraft() {
      const index = previewRef.current;
      if (index === null) return;
      previewRef.current = null;
      if (!validEffort || disabled || levels[index]?.disabled || (index === effortIndex && !props.effortInherited)) { cancelDraft(); return; }
      run(() => onEffort(index)).then(() => {
        if (mounted.current) setPreview(null);
      });
    }
    function trapTab(event) {
      if (!openRef.current || event.key !== 'Tab') return;
      const scope = searchOpenRef.current ? searchRef.current : settingsOpenRef.current ? settingsRef.current : panelRef.current;
      if (!scope) return;
      const nodes = tabStops(Array.from(scope.querySelectorAll(focusable)).filter((el) => el.getClientRects().length && !el.closest('[aria-hidden="true"]')));
      if (!nodes.length) { event.preventDefault(); scope.focus({ preventScroll: true }); return; }
      const first = nodes[0], last = nodes[nodes.length - 1], active = scope.ownerDocument.activeElement;
      if (event.shiftKey && (active === first || !nodes.includes(active))) { event.preventDefault(); last.focus({ preventScroll: true }); }
      else if (!event.shiftKey && (active === last || !nodes.includes(active))) { event.preventDefault(); first.focus({ preventScroll: true }); }
    }
    function row(model, nested, extra = false) {
      const starred = favoritePairs.some((f) => same(f, model));
      const selected = current && current.provider === model.provider && current.model === model.id;
      return h('div', { className: 'dsh-qmp-row' + (selected ? ' is-current' : '') +
          (!nested && drag?.source === pairKey(model) ? ' is-dragging' : '') +
          (!nested && drag?.target === pairKey(model) && drag.source !== drag.target ? ' drop-' + drag.edge : ''),
          key: pairKey(model), 'data-favorite-key': nested ? undefined : pairKey(model) },
        !nested ? h('button', { type: 'button', className: 'dsh-qmp-drag',
          title: translate('reorderHint'), 'aria-label': translate('reorder') + ': ' + (model.name || model.id),
          'aria-describedby': uid + '-sort-help', onPointerDown: e => startDrag(e, model),
          onPointerMove: updateDrag, onPointerUp: finishDrag, onPointerCancel: cancelDrag, onLostPointerCapture: cancelDrag,
          onClick: e => { e.preventDefault(); e.stopPropagation(); }, onKeyDown: e => keyboardMove(e, model) },
          h('svg', { width: 14, height: 20, viewBox: '0 0 14 20', fill: 'currentColor', 'aria-hidden': true },
            ...[5, 10, 15].flatMap(y => [4, 10].map(x => h('circle', { key: x + '-' + y, cx: x, cy: y, r: 1.3 }))))) : null,
        h('button', { type: 'button', className: 'dsh-qmp-model', disabled: !!model.missing,
          'aria-disabled': disabled || !!model.missing,
          'aria-pressed': !!selected, onClick: () => { if (!disabled && !model.missing) select(model); }, title: model.provider + ' / ' + model.id },
        h('span', { className: 'dsh-qmp-model-name' }, model.name || model.id),
        h('span', { className: 'dsh-qmp-provider' }, providerLabel(model),
          model.missing ? ' · ' + translate('unavailable') : ''),
        selected ? h('span', { className: 'dsh-qmp-check', 'aria-hidden': true }, '✓') : null),
        wide && nested && !extra ? h(ModelEffort, { model, store: props.effortStore, getState: props.getModelEffort, save: saveDepth, t }) : null,
        extra && model.missing ? null : h('button', { type: 'button', className: 'dsh-qmp-star',
          'aria-label': translate(starred ? 'unstar' : 'star') + ': ' + (model.name || model.id),
          'aria-pressed': starred, title: translate(starred ? 'unstar' : 'star'),
          onClick: (event) => {
            if (extra && favoritePairs.length >= maxFavorites && !searchOpen) showSearch();
            star(model, undefined, { nested: nested && !extra, row: event.currentTarget.parentElement });
          } },
          h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false,
            fill: starred ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinejoin: 'round' },
            h('path', { d: 'm12 2.8 2.8 5.75 6.35.93-4.59 4.47 1.08 6.31L12 17.28l-5.64 2.98 1.08-6.31-4.59-4.47 6.35-.93Z' }))));
    }
    const failure = error || (localError && translate('operationFailed'));
    function channelSection(g) {
      const name = g.name === g.id ? g.id : g.name + ' · ' + g.id;
      const heading = h(React.Fragment, null,
        h('span', { className: 'dsh-qmp-channel-badge', 'aria-hidden': true }, 'API'),
        h('span', { className: 'dsh-qmp-channel-name' }, h('strong', { title: g.name }, g.name),
          g.name !== g.id ? h('span', { title: g.id }, g.id) : null));
      const rows = g.models.map(m => row(m, true));
      return wide ? h(ChannelSection, { key: g.id, name, heading, forceOpen: !!normalizedQuery, jump, provider: g.id, t }, rows) :
        h('section', { className: 'dsh-qmp-channel', key: g.id, 'aria-label': name },
          h('header', { className: 'dsh-qmp-channel-heading' }, heading), rows);
    }
    function errorNotice() {
      // 错误只出现在当前操作的那一层。正常时不生成隐藏的重试按钮，也不占用面板底部。
      return !failure ? null : h('div', { className: 'dsh-qmp-error', role: 'alert' },
        h('span', { title: failure }, failure), h('button', { type: 'button', className: 'dsh-qmp-text-button',
          disabled: busy || pending, onClick: () => { setLocalError(false); reload(); } }, translate('reload')));
    }
    function overlay(node) {
      // 使用宿主可选 portal 避免被输入区 overflow 裁切，不引入另一份 React。
      return createPortal && rootRef.current ? createPortal(h('div', { ...isolation, lang:t('host.lang'), className: 'dsh-qmp dsh-qmp-portal' }, node), rootRef.current.ownerDocument.body) : node;
    }
    // 焦点变化不等于离开浮层：宿主刷新/禁用控件也会 blur。只由外部指针、
    // Escape 和明确关闭按钮关闭；保留键盘 Tab trap 与 range 自身的 blur 提交。
    return h('div', { ...isolation, lang:t('host.lang'), className: 'dsh-qmp', ref: rootRef, onKeyDown: trapTab },
      h('button', { type: 'button', className: 'dsh-qmp-trigger', ref: triggerRef,
        'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? (wide ? searchId : panelId) : undefined,
        title: trigger.text, 'aria-label': translate('title') + ': ' + trigger.text, onClick: () => {
          if (open) closePanel(true); else {
            openRef.current = true; setOpen(true);
            if (onOpen) onOpen();
          }
        } }, trigger.channel ? h('span', { className: 'dsh-qmp-trigger-channel' }, trigger.channel) : null,
        h('span', { className: 'dsh-qmp-trigger-label' }, (trigger.channel ? '· ' : '') + trigger.model),
        trigger.effort ? h('span', { className: 'dsh-qmp-trigger-effort' }, '· ' + trigger.effort) : null,
        h('span', { className: 'dsh-qmp-trigger-chevron', 'aria-hidden': true }, open ? '▴' : '▾')),
      open ? overlay(h('section', { ...isolation, id: panelId, ref: panelRef,
        style: wide ? { display: 'contents' } : position ? { position: 'fixed', width: position.width, left: position.left, ...primary }
          : { visibility: 'hidden' }, className: 'dsh-qmp-panel',
        role: wide ? 'presentation' : 'dialog', 'aria-label': wide ? undefined : translate('title'), tabIndex: wide ? undefined : -1,
        'aria-busy': wide ? undefined : !!(busy || pending || loading) },
        h('div', { className: 'dsh-qmp-primary',
          style: wide || (position?.side === 'inside' && (searchOpen || settingsOpen)) ? { display: 'none' } : undefined },
          h('header', { className: 'dsh-qmp-header' }, h('strong', null, translate('title')),
            h('span', { className: 'dsh-qmp-status' + (!locked && !loading && (busy || pending) ? ' is-saving' : ''), role: 'status' },
              locked ? translate('locked') : loading ? translate('loading') : (busy || pending) ? translate('saving') : ''),
            h('button', { type: 'button', className: 'dsh-qmp-icon', ref: expandRef, title: translate('expand'),
              'aria-label': translate('expand'), 'aria-haspopup': 'dialog', onClick: () => showSearch(true) },
              icon('M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6')),
            settingsNode ? h('button', { type: 'button', className: 'dsh-qmp-icon', ref: settingsButtonRef,
              'aria-label': t('host.settings'), title: t('host.settings'), 'aria-expanded': settingsOpen,
              'aria-controls': settingsOpen ? settingsId : undefined,
              onClick: () => settingsOpen ? closeSettings(true) : showSettings() },
              h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
                strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                h('path', { d: 'M9.8 3.2h4.4l.5 2.2c.6.2 1.1.5 1.6.9l2.1-.8 2.2 3.8-1.6 1.5c.1.8.1 1.6 0 2.4l1.6 1.5-2.2 3.8-2.1-.8c-.5.4-1 .7-1.6.9l-.5 2.2H9.8l-.5-2.2c-.6-.2-1.1-.5-1.6-.9l-2.1.8-2.2-3.8L5 13.2a9 9 0 0 1 0-2.4L3.4 9.3l2.2-3.8 2.1.8c.5-.4 1-.7 1.6-.9l.5-2.2Z' }),
                h('circle', { cx: 12, cy: 12, r: 2.7 }))) : null,
            h('button', { type: 'button', className: 'dsh-qmp-icon', 'aria-label': translate('close'), onClick: () => closePanel(true) }, '×')),
          !searchOpen && errorNotice(),
          h('div', { className: 'dsh-qmp-section-heading' }, h('span', null, translate('favorites')),
            h('span', { className: 'dsh-qmp-count' }, favoritePairs.length + '/' + maxFavorites),
            h('button', { type: 'button', className: 'dsh-qmp-text-button', ref: searchButtonRef,
              'aria-expanded': searchOpen, 'aria-controls': searchOpen ? searchId : undefined,
              onClick: () => searchOpen ? closeSearch() : showSearch() }, translate('allModels') + ' ›')),
          h('span', { id: uid + '-sort-help', className: 'dsh-qmp-sr-only' }, translate('reorderHint')),
          h('span', { className: 'dsh-qmp-sr-only', role: 'status' }, orderNotice && translate('orderSaved') + ': ' + orderNotice),
          h('div', { className: 'dsh-qmp-favorites' }, favoriteModels.length ? favoriteModels.map((m) => row(m, false)) :
            h('p', { className: 'dsh-qmp-hint' }, translate('emptyFavorites'))),
          h('section', { className: 'dsh-qmp-effort', 'aria-labelledby': effortId },
            currentExtra ? h('section', { className: 'dsh-qmp-current', 'aria-label': translate('current') },
              h('div', { className: 'dsh-qmp-section-heading' }, translate('current')), row(currentExtra, true, true)) : null,
            h('div', { className: 'dsh-qmp-section-heading' }, h('label', { id: effortId, htmlFor: effortId + '-range' }, translate('effort')),
              h(Five.Value, { levels, index:safePreview, name:translate('effort'), disabled:disabled || !validEffort,
                menuIndex:preview === null ? props.effortMenuIndex : safePreview,
                title:[effortLabel, inherited && props.inheritedFrom, props.effortSource].filter(Boolean).join('\n'),
                label:effortLabel, change:i=>{ setDraft(i); commitDraft(); } })),
            validEffort ? h(Five, { id: effortId + '-range', name: translate('effort'), levels, index: safePreview,
              inherited, stopped:/^(off|none|disabled)$/i.test(levels[safePreview]?.id),
              disabled, retainedLabel: props.retainedLabel, preview: setDraft, commit: commitDraft, cancel: cancelDraft, t }) : null),
          teamNode ? h('div', { className: 'dsh-qmp-team' }, teamNode) : null),
        settingsOpen && settingsNode ? h('section', { ...isolation, id: settingsId, ref: settingsRef, tabIndex: -1,
          style: settingsGeometry(position),
          className: 'dsh-qmp-settings-panel', role: 'dialog', 'aria-label': t('host.settings') },
          h('header', { className: 'dsh-qmp-header' }, h('strong', null, t('host.settings')),
            h('button', { type: 'button', className: 'dsh-qmp-icon', 'aria-label': translate('back'), onClick: () => closeSettings(true) }, '×')),
          settingsNode) : null,
        searchOpen ? h('section', { ...isolation, id: searchId, ref: searchRef, tabIndex: -1,
          style: wide ? undefined : position ? { position: 'fixed', top: position.top, height: position.height, maxHeight: position.height,
            left: position.side === 'right' ? position.left + position.width + 8 : position.left,
            width: position.width } : { visibility: 'hidden' },
          className: 'dsh-qmp-search ' + (wide ? 'dsh-qmp-wide' : 'dsh-qmp-search-' + (position?.side || 'inside')), role: 'dialog', 'aria-label': translate('allModels') },
          h('header', { className: 'dsh-qmp-header' }, h('strong', null, translate('allModels')),
            wide ? h('span', { className: 'dsh-qmp-count' }, translate('channel') + ' ' + groups.length + ' · ' + translate('models') + ' ' + filtered.length) : null,
            wide ? h('button', { type: 'button', className: 'dsh-qmp-icon', title: translate('compact'), 'aria-label': translate('compact'),
              onClick: () => { if (channel === null) setChannel(''); showSearch(false); } }, icon('M10 4v6H4M20 10h-6V4M14 20v-6h6M4 14h6v6')) : null,
            h('button', { type: 'button', className: 'dsh-qmp-icon', 'aria-label': translate('back'), onClick: closeSearch }, '×')),
          h(wide ? WideBody : React.Fragment, wide ? { channels, readQuota: props.readQuota, channel, onChannel: navigateChannel, favoriteCount: favoritePairs.length,
            t, summary: trigger.text, notice: locked ? translate('locked') : loading ? translate('loading') : busy || pending ? translate('saving') : notice && translate('selected') + ': ' + notice } : null,
          h('div', { className: 'dsh-qmp-query-wrap' }, h('input', { ref: inputRef, type: 'search', className: 'dsh-qmp-query', value: query,
            placeholder: translate('search'), 'aria-label': translate('search'), onChange: (e) => {
              if (wide && channel !== null) { setJump(null); setChannel(''); }
              setQuery(e.target.value);
            } })),
          !wide && h('label', { className: 'dsh-qmp-channel-filter' }, h('span', null, translate('channel')),
            h('select', { value: channel, onChange: e => setChannel(e.target.value), 'aria-label': translate('channel') },
              h('option', { value: '' }, translate('allChannels') + ' (' + channels.length + ')'),
              channels.map(g => h('option', { key: g.id, value: g.id }, g.name + (g.name !== g.id ? ' · ' + g.id : ''))))),
          errorNotice(),
          replacement ? h('div', { className: 'dsh-qmp-replace', role: 'group', 'aria-label': translate('replaceFavorite') },
            h('p', null, translate('replaceFavorite') + ': ' + (replacement.name || replacement.id)),
            favoriteModels.map((m, i) => h('button', { type: 'button', className: 'dsh-qmp-replace-option', key: pairKey(m), ref: i === 0 ? replaceFirst : undefined,
              title: m.provider + ' / ' + m.id,
              onClick: () => star(replacement, { provider: m.provider, id: m.id }) }, translate('replace') + ' ' + (m.name || m.id) + ' · ' +
                providerLabel(m))),
            h('button', { type: 'button', className: 'dsh-qmp-text-button', onClick: leaveReplacement }, translate('cancel'))) : null,
          wide && h('div', { className: 'dsh-qmp-columns', 'aria-hidden': true },
            ['models','thinking','effortPreference','stars'].map(key => h('span', { key }, translate(key)))),
          h('div', { className: 'dsh-qmp-results', ref: resultsRef, onScroll: wide ? followChannel : undefined }, groups.length ? groups.map(channelSection) :
            h('p', { className: 'dsh-qmp-hint' }, translate(loading ? 'loading' :
              wide && channel === null && !favoritePairs.length && !normalizedQuery ? 'emptyFavorites' : 'noModels'))))) : null)) : null);
  };
}

module.exports = { triggerSummary, providerLabel, unstarredCurrent, visibleChannel, groupChannels, favoriteDrop, createView, horizontalLayout, panelLayout, primaryGeometry, settingsGeometry, sameLayout, containsEvent, stopComposerEvent, remoteBlocked, tabStops };
