'use strict';

const NS = 'quick-model-panel';
const LANGUAGE_KEY = 'dsh-quick-model-panel.language.v1';
function panelLanguage(storage) {
  const key = LANGUAGE_KEY, choices = ['zh','en'];
  const listeners = new Set();
  let current = null;
  function update(value) {
    const next = choices.includes(value) ? value : null;
    if (next === current) return;
    current = next;
    for (const fn of listeners) fn();
  }
  try { update(storage.getItem(key)); } catch { /* 未选语言时沿用宿主语言。 */ }
  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    snapshot: () => current, update,
    set(value) {
      if (!choices.includes(value)) return false;
      update(value);
      try { storage.setItem(key, value); return true; } catch { return false; }
    },
  };
}
const SEAT = 'conversation.input.model';
const same = (selection, model) => !!selection && !!model && selection.provider === model.provider && selection.model === model.id;

async function readEfforts(signal, request = fetch, sessionId) {
  const response = await request('/api/quick-model-panel/efforts', {method:'POST', body:sessionId, redirect:'error', signal});
  if (!response.ok) throw new Error('effort catalog unavailable');
  const {order, inherited} = await response.json();
  return {order:Array.isArray(order) ? order : [], inherited:inherited === true};
}

function defaultName(t, level) {
  if (!level?.id) return t('host.default');
  return t('host.defaultNamed').replace('{level}', () => level.label);
}


// 未声明默认档时，“提供方默认”表示省略参数，不等同于最低档。
function effortState(model, selection, resolveEffort, defaultLabel) {
  const { levels: real, fallback, effective } = resolveEffort(model, selection?.reasoningEffort);
  if (!real.length) return { levels: [], index: -1, effective: undefined };
  const levels = fallback === undefined ? [{ id: null, label: defaultLabel }, ...real] : real;
  // 目录移除历史档位后只保留其显示值，不把默认档误标成当前档，也不让旧值重新提交。
  const saved = selection?.reasoningEffort;
  if (typeof saved === 'string' && saved.trim() && saved !== effective)
    return { levels, index: -1, effective, retained: { id: saved, label: saved } };
  return { levels, index: levels.findIndex(e => e.id === (effective ?? null)), effective };
}

function sessionDepth(model, selection, resolveEffort, t, inherited) {
  const state = effortState(model, selection, resolveEffort, t('host.default'));
  const retainedLabel = state.retained?.id ?? (!state.levels.length ? selection?.reasoningEffort : undefined);
  const levels = state.levels.slice();
  let index = state.index;
  if (levels.length && levels[0].id !== null) {
    levels.unshift({id:null,label:t('host.default')});
    if (index >= 0) index++;
  }
  const automatic = levels.length > 0 && !retainedLabel && (inherited || !selection?.reasoningEffort);
  if (levels.length) levels[0] = {id:null, label:defaultName(t, levels.find(x => x.id === model.depth?.fallback))};
  // 继承的显式值单独占位，否则再次选择同一档不会触发原生 change。
  return { levels, index, retainedLabel, menuIndex:!selection?.reasoningEffort ? 0 : automatic ? -1 : index,
    inherited:automatic, defaultLabel:automatic ? defaultName(t,levels[index]) : undefined,
    notice:!levels.length && model?.depth ? t(model.depth.notice) : undefined };
}

// 同一页面的 storage 事件不会回发给写入者，因此同时通知本窗口的订阅方。
function sharedFavorites(storage, createFavorites) {
  const favorites = createFavorites(storage), listeners = new Set();
  let cached = favorites.read();
  const publish = next => {
    if (next.length === cached.length && next.every((p, i) => p.provider === cached[i].provider && p.id === cached[i].id)) return;
    cached = next; for (const notify of listeners) notify();
  };
  const refresh = () => publish(favorites.read());
  // 本次操作已返回实际持久化的星标；不要为每次点击同步重读 localStorage。
  const mutate = (key, ...args) => { const result = favorites[key](...args); publish(result.pairs); return result; };
  return { getSnapshot: () => cached, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    seed: pair => mutate('seed', pair), toggle: (model, replace) => mutate('toggle', model, replace),
    move: (source, target, edge) => mutate('move', source, target, edge), refresh };
}

// 模型偏好与收藏一样在同页立即通知；按 provider+模型 ID 区分，跨窗口由 storage 事件刷新。
function sharedModelEfforts(storage, createModelEfforts) {
  const efforts = createModelEfforts(storage), listeners = new Set();
  let cached = efforts.read();
  const publish = next => {
    if (next.length === cached.length && next.every((entry, i) => entry.provider === cached[i].provider &&
      entry.id === cached[i].id && entry.levelId === cached[i].levelId)) return;
    cached = next; for (const notify of listeners) notify();
  };
  const refresh = () => publish(efforts.read());
  const mutate = (key, ...args) => { const result = efforts[key](...args); if (result.ok) publish(result.efforts); return result; };
  return {
    getSnapshot: () => cached,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    get: model => {
      if (!model || typeof model.provider !== 'string' || typeof model.id !== 'string') return undefined;
      return cached.find(entry => entry.provider === model.provider && entry.id === model.id)?.levelId;
    },
    set: (model, levelId) => mutate('set', model, levelId),
    reset: model => mutate('reset', model),
    refresh,
  };
}

// 历史投影尚不完整时不执行关闭，已有请求的会话则必须先由用户确认。
function teamDecision(mode, history, to, confirmed) {
  if (typeof mode?.enabled !== 'boolean' || history?.lastUsed === undefined || typeof to !== 'boolean') return 'blocked';
  if (mode.enabled === to) return 'unchanged';
  return !to && history.lastUsed !== null && !confirmed ? 'confirm' : 'write';
}

// 宽面板只配置偏好，不接收模型选择接口，也不依赖当前会话是否正在生成。
function saveModelEffort(store, model, levelId, resolveEffort) {
  if (levelId === undefined) return store.reset(model).ok;
  const { levels, fallback } = resolveEffort(model);
  if (!levels.length || (levelId === null ? fallback !== undefined : !levels.some(level => !level.disabled && level.id === levelId))) return false;
  return store.set(model, levelId).ok;
}

function currentEffortSelection(selected, level, now) {
  // 目录可能先于组件收到深度更新。只要还是同一渠道、同一模型，就提交这次明确点选的档位。
  if (!level || level.disabled || !same(now, selected)) return null;
  return { provider: now.provider, model: now.model, ...(level.id === null ? {} : { reasoningEffort: level.id }) };
}

function createPlugin(React, createPortal, { createView, normalizeModels, checkedModel, resolveEffort, preferredEffort, selectionForModelEffort, effortOptions, createFavorites, createModelEfforts, modelEffortState, MAX_FAVORITES, FAVORITES_KEY, MODEL_EFFORTS_KEY, createQuotaReader, Five }, dictionaries, css) {
  const h = React.createElement, { useId, useState, useRef, useEffect, useMemo, useSyncExternalStore } = React;
  const View = createView(React, createPortal);
  function SettingsControl({ form, models, t, language }) {
    const id = useId();
    const [languageError, setLanguageError] = useState(false);
    const [saving, setSaving] = useState(false), [failed, setFailed] = useState(false);
    const active = useRef(false), draftRef = useRef(0), editing = useRef(false), returnFocus = useRef(null);
    // 保存中会暂时禁用输入；先把焦点交给可聚焦的设置层，避免浏览器把它丢到页面 body。
    useEffect(() => {
      if (saving || !returnFocus.current) return;
      const { scope, input } = returnFocus.current;
      returnFocus.current = null;
      if (!scope.isConnected || scope.ownerDocument.activeElement !== scope) return;
      // 保存失败会把单选框恢复为旧值；不可把焦点放回已不在原生 Tab 顺序中的未选项。
      const target = input.type === 'radio' && !input.checked
        ? [...scope.querySelectorAll('input[type="radio"]')].find(el => el.name === input.name && el.checked && !el.disabled)
        : input;
      if (target?.isConnected && !target.disabled) target.focus({ preventScroll: true });
    }, [saving]);
    const watch = useMemo(() => ({ subscribe: fn => form.subscribe(fn), snapshot: () => form.getSnapshot() }), [form]);
    const { status, value, writable } = useSyncExternalStore(watch.subscribe, watch.snapshot);
    const enabled = status === 'ready' && writable;
    const savedEffort = value?.defaultEffort ?? '';
    // 复用当前深度的 range 与刻度样式，但这里提交的是未来会话的配置，不改当前会话。
    const inheritLabel = t('host.followDSH');
    const levels = useMemo(() => [{ id: '', label: inheritLabel }, ...effortOptions(models, savedEffort)],
      [models, savedEffort, inheritLabel]);
    const savedIndex = Math.max(0, levels.findIndex(level => level.id === savedEffort));
    const [preview, setPreview] = useState(savedIndex);
    useEffect(() => { editing.current = false; draftRef.current = savedIndex; setPreview(savedIndex); }, [savedIndex, levels]);
    const index = Math.max(0, Math.min(levels.length - 1, preview));
    async function save(field, next) {
      if (!enabled || active.current) return false;
      active.current = true;
      const input = typeof document !== 'undefined' ? document.activeElement : null;
      const scope = input?.closest?.('.dsh-qmp-settings-panel');
      if (scope && (input?.type === 'radio' || input?.type === 'range' || input?.type === 'select-one')) {
        returnFocus.current = { scope, input };
        scope.focus({ preventScroll: true });
      }
      setSaving(true); setFailed(false);
      try { const ok = await form.set(field, next); setFailed(!ok); return ok; }
      catch { setFailed(true); return false; }
      finally { active.current = false; setSaving(false); }
    }
    function commit() {
      if (!editing.current) return;
      editing.current = false;
      const next = levels[draftRef.current];
      if (!enabled || active.current || !next || next.disabled || next.id === savedEffort) { setPreview(savedIndex); return; }
      // 只让表单权威快照驱动成功态；目录变化时旧异步回调不能用旧索引重绘刻度。
      void save('defaultEffort', next.id).then(ok => { if (!ok && !editing.current) setPreview(savedIndex); });
    }
    return h('div', { className: 'dsh-qmp-settings-fields' },
      h('section', { className: 'dsh-qmp-settings-section' },
        h('div', { className: 'dsh-qmp-language' },
          h('h3', { id: id + '-language' }, t('host.language')),
          h('div', { role: 'radiogroup', 'aria-labelledby': id + '-language' },
            [['zh', '中文'], ['en', 'English']].map(([code, label]) =>
              h('label', { key: code, lang: code },
                h('input', { type:'radio', name:id + '-language', value:code, checked:t('host.lang') === code,
                  onChange: () => setLanguageError(!language.set(code)) }), h('span', null, label))))),
        languageError ? h('p', { className:'dsh-qmp-settings-feedback', role:'alert' }, t('host.languageError')) : null),
      h('section', { className: 'dsh-qmp-settings-section' },
        h('h3', { id: id + '-team' }, t('host.settingsTeam')),
        h('div', { className: 'dsh-qmp-radio-group', role: 'radiogroup', 'aria-labelledby': id + '-team' },
          [['on', t('host.on')], ['off', t('host.off')], ['inherit', t('host.inherit')]].map(([option, label]) =>
            h('label', { className: 'dsh-qmp-radio-option', key: option },
              h('input', { type: 'radio', name: id + '-team', value: option,
                checked: (value?.newSessionTeam ?? 'inherit') === option, disabled: !enabled || saving,
                onChange: () => { if (!active.current) void save('newSessionTeam', option); } }), h('span', null, label))))),
      h('section', { className: 'dsh-qmp-settings-section' },
        h('div', { className: 'dsh-qmp-section-heading' },
          h('label', { id: id + '-effort', htmlFor: id + '-range' }, t('host.settingsEffort')),
          h('button', { type: 'button', className: 'dsh-qmp-help-icon', 'aria-label': t('host.helpLabel'),
            'aria-describedby': id + '-help' },
            h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
              strokeWidth: 1.75, strokeLinecap: 'round', 'aria-hidden': true },
              h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 7.5v5.5M12 16.5v.1' }))),
          h('span', { id: id + '-help', role: 'tooltip', className: 'dsh-qmp-settings-help' }, t('host.settingsHelp')),
          h(Five.Value, { levels, index, name:t('host.settingsEffort'), label:levels[index].label,
            disabled:!enabled || saving, change:i=>{ void save('defaultEffort', levels[i].id); } })),
        h(Five, { id: id + '-range', name: t('host.settingsEffort'), levels, index, t,
          stopped:levels[index].id === 'off',
          disabled: !enabled || saving || levels.length < 2,
          preview: i => { editing.current = true; draftRef.current = i; setPreview(i); }, commit,
          cancel: () => { editing.current = false; setPreview(savedIndex); } })),
      failed ? h('p', { className: 'dsh-qmp-settings-feedback', role: 'alert' }, t('host.failed')) :
        h('p', { className: 'dsh-qmp-settings-feedback', role: 'status' }, saving ? t('qmp.saving') : status === 'loading' ? t('qmp.loading') : !enabled ? t('host.settingsUnavailable') : ''));
  }
  function TeamControl({ mode, locked, pending, t, change }) {
    const [confirm, setConfirm] = useState(false);
    useEffect(() => { if (!mode.enabled) setConfirm(false); }, [mode.enabled]);
    async function act(to, confirmed) {
      if (locked || pending) return;
      const decision = await change(to, confirmed);
      if (decision === 'confirm') setConfirm(true);
      else if (decision === 'ok' || decision === 'unchanged') setConfirm(false);
    }
    return h(React.Fragment, null,
      h('button', { type: 'button', className: 'dsh-qmp-team-toggle', role: 'switch', 'aria-checked': mode.enabled,
        'aria-label': t('host.team'), disabled: locked, 'aria-disabled': locked || pending || confirm,
        onClick: () => { if (!confirm) void act(!mode.enabled, false); } },
        h('span', { className: 'dsh-qmp-team-label' }, t('host.team')),
        h('span', { className: 'dsh-qmp-switch-track', 'aria-hidden': true }, h('span', { className: 'dsh-qmp-switch-thumb' }))),
      confirm && mode.enabled ? h('div', { className: 'dsh-qmp-team-confirm', role: 'group', 'aria-label': t('host.confirmTitle') },
        h('p', null, t('host.confirmBody')),
        h('button', { type: 'button', disabled: locked, 'aria-disabled': locked || pending, onClick: () => { if (!pending) setConfirm(false); } }, t('host.cancel')),
        h('button', { type: 'button', disabled: locked, 'aria-disabled': locked || pending, onClick: () => void act(false, true) }, t('host.confirmTitle'))) : null);
  }
  function Seat({ effortStore, readQuota, ...props }) {
    const child = props.useSession(s => s.subagent !== null);
    const listedChild = props.useSessions(s => s.byId[props.sessionId]?.origin === 'subagent');
    return child || listedChild || !props.isRoot() ? null : h(Root, { ...props, effortStore, readQuota, key: props.sessionId });
  }
  function Root({ dir, sessionId, isRoot, setTeam, favStore, effortStore, settingsForm, readQuota, language, t: hostT, useProjection, locked }) {
    const preferred = useSyncExternalStore(language.subscribe, language.snapshot);
    const lang = preferred || (hostT('host.lang') === 'en' ? 'en' : 'zh');
    const t = useMemo(() => key => dictionaries[lang][key] ?? key, [lang]);
    const connection = useMemo(() => ({ subscribe: fn => dir.store.subscribe(fn), snapshot: () => dir.store.getSnapshot() }), [dir]);
    const state = useSyncExternalStore(connection.subscribe, connection.snapshot);
    const mode = useProjection('agentTeam'), history = useProjection('modelSelection');
    const favs = useSyncExternalStore(favStore.subscribe, favStore.getSnapshot);
    const settingsWatch = useMemo(() => ({ subscribe: fn => settingsForm.subscribe(fn), snapshot: () => {
      const snapshot = settingsForm.getSnapshot();
      return snapshot.status === 'ready' ? snapshot.value?.defaultEffort : undefined;
    } }), [settingsForm]);
    const globalEffort = useSyncExternalStore(settingsWatch.subscribe, settingsWatch.snapshot);
    const [pending, setPending] = useState(false), [error, setError] = useState('');
    const gate = useRef(false), alive = useRef(false), opened = useRef(false), initialized = useRef(false);
    const current = state.current;
    const [order, setOrder] = useState([]);
    const [startupChoice, setStartupChoice] = useState(null);
    useEffect(() => {
      const control = new AbortController();
      readEfforts(control.signal, fetch, sessionId).then(result => {
        if (control.signal.aborted) return;
        setOrder(old => old.length === result.order.length && old.every((id,i)=>id===result.order[i]) ? old : result.order);
        setStartupChoice(result.inherited ? history?.next : null);
      }).catch(() => { if (!control.signal.aborted) setStartupChoice(null); });
      return () => control.abort();
    }, [sessionId, history?.next]);
    const models = useMemo(() => normalizeModels(state.groups).map(m => checkedModel(m, order)), [state.groups, order]);
    const selected = useMemo(() => models.find(m => same(current, m)), [models, current?.model, current?.provider]);
    const defaultLabel = t('host.default');
    const inheritedSelection = useRef(null);
    const fromCommon = current != null && (inheritedSelection.current === current ||
      (startupChoice != null && startupChoice === history?.next &&
        startupChoice.provider === current.provider && startupChoice.model === current.model && startupChoice.reasoningEffort === current.reasoningEffort));
    const inherited = history?.next === null || fromCommon;
    const effort = useMemo(() => sessionDepth(selected,current,resolveEffort,t,inherited),
      [selected, current?.reasoningEffort, t, inherited]);
    const getModelEffort = React.useCallback((model, local) => {
      const raw = modelEffortState(model, { local, global: globalEffort, defaultLabel });
      const { source } = preferredEffort(model,local,globalEffort);
      const manual = source === 'model' && local !== null;
      const reset = local === undefined ? raw : modelEffortState(model, {global:globalEffort, defaultLabel});
      return { ...raw, inherited: !manual, defaultLabel:defaultName(t,reset.levels[reset.index]),
        currentLabel:manual ? undefined : defaultName(t,raw.levels[raw.index]),
        source: t(manual ? 'host.individual' : source === 'global' ? 'host.followCommon' : 'host.followDSH') + '\n' + t(model.depth.source),
        notice:t(model.depth.notice) };
    }, [globalEffort, defaultLabel, t]);
    // 短暂写入不是会话被锁。将两者合并会让整个浮层反复变灰、显示锁定提示，还会吞掉本地星标点击。
    const remotePending = state.pending != null || pending;
    const latest = useRef(null);
    latest.current = { locked, mode, history };
    function reload() {
      if (!isRoot()) return;
      setError(''); void dir.load().catch(() => { if (alive.current) setError('qmp.operationFailed'); });
    }
    useEffect(() => { alive.current = true; reload(); return () => { alive.current = false; }; }, [dir]);
    function initialize(selection) {
      if (!opened.current || initialized.current || !selection) return;
      const result = favStore.seed({ provider: selection.provider, id: selection.model });
      if (result.ok) initialized.current = true; else setError('host.storage');
    }
    function onOpen() {
      opened.current = true; favStore.refresh(); effortStore.refresh(); initialize(dir.store.getSnapshot().current);
    }
    // 只有首次展开早于目录加载时才需补初始化；平常切模型不再触碰星标存储。
    useEffect(() => { initialize(current); }, [current?.provider, current?.model]);
    // 切换页面/会话后，旧控件不得写入；拒绝连点，不把控件预先涂成已生效。
    async function write(action) {
      if (!alive.current || !isRoot() || latest.current.locked || dir.store.getSnapshot().pending || gate.current) return false;
      gate.current = true; setPending(true); setError('');
      try {
        const res = await action();
        if (!res?.ok) throw new Error('operation failed');
        return true;
      } catch { if (alive.current) setError('qmp.operationFailed'); return false; }
      finally { gate.current = false; if (alive.current) setPending(false); }
    }
    function onSelect(model) {
      const now = dir.store.getSnapshot();
      if (now.groups !== state.groups) return false;
      const exact = models.find(m => m.provider === model.provider && m.id === model.id);
      if (!exact) return false;
      if (same(now.current, exact)) return true;
      // 单模型本地设置优先；否则沿用跨模型默认，目标不支持时回退到目标模型自己的默认档。
      const local = effortStore.get(exact);
      const global = settingsWatch.snapshot();
      const next = selectionForModelEffort(exact, local, global);
      const fromGlobal = preferredEffort(exact,local,global).source === 'global';
      return write(async () => {
        const result = await dir.select(next);
        if (result?.ok) inheritedSelection.current = fromGlobal ? dir.store.getSnapshot().current : null;
        return result;
      });
    }
    function onEffort(index) {
      const now = dir.store.getSnapshot();
      if (now.groups !== state.groups) return false;
      const next = currentEffortSelection(selected, effort.levels[index], now.current);
      if (!next) return false;
      return write(async () => {
        const result = await dir.select(next);
        if (result?.ok) inheritedSelection.current = null;
        return result;
      });
    }
    function onModelEffort(model, levelId) {
      if (!alive.current || !isRoot() || !models.includes(model) || dir.store.getSnapshot().groups !== state.groups) return;
      const ok = saveModelEffort(effortStore, model, levelId, resolveEffort);
      if (!ok) setError('host.effortFailed');
      else if (error === 'host.effortFailed') setError('');
    }
    function mutateFavorites(action) {
      const res = action();
      setError(res.ok ? '' : res.status === 'storage-error' ? 'host.storage' : 'host.stale');
      return res;
    }
    function onStar(model, replace) {
      const res = mutateFavorites(() => favStore.toggle(model, replace));
      if (!res.ok) throw new Error(res.status);
      return true;
    }
    function onMove(source, target, edge) {
      return mutateFavorites(() => favStore.move(source, target, edge)).ok;
    }
    async function changeTeam(to, confirmed) {
      const { mode: m, history: hist } = latest.current, decision = teamDecision(m, hist, to, confirmed);
      if (locked || remotePending || !isRoot()) return 'blocked';
      if (decision !== 'write') return decision;
      return await write(() => setTeam(to)) ? 'ok' : 'failed';
    }
    const teamNode = mode && typeof mode.enabled === 'boolean' ? h(TeamControl, { mode, t,
      locked: !!locked || history?.lastUsed === undefined, pending: remotePending, change: changeTeam }) : null;
    // 提供方错误可能包含私有 URL 或鉴权字段；面板只显示固定文案，不回显异常原文。
    const failures = state.failures?.length ? t('qmp.operationFailed') : '';
    const settingsNode = h(SettingsControl, { form: settingsForm, models, t, language });
    return h(View, { t, modelName: selected?.name || current?.model, models, current, favs, levels: effort.levels,
      effortDefault:effort.defaultLabel, effortInherited:effort.inherited, effortNotice:effort.notice, effortMenuIndex:effort.menuIndex,
      effortSource:selected ? t(selected.depth.source) : '',
      inheritedFrom:effort.inherited ? t(fromCommon ? 'host.followCommon' : 'host.followDSH') : '',
      effortIndex: effort.index, retainedLabel: effort.retainedLabel, effortStore, getModelEffort, onModelEffort, readQuota, maxFavorites: MAX_FAVORITES, onOpen, onStar, onMove, onSelect, onEffort, teamNode, settingsNode,
      locked: !!locked, pending: remotePending, error: error ? t(error) : state.error ? t('host.failed') : failures, reload, loading: state.status === 'loading' });
  }
  return { inject: ['slots', 'locale', 'sessions', 'modelDirectories', 'configForms', 'remote', 'remote.agentTeams'], apply(ctx) {
    ctx.effect(() => ctx.locale.register(NS, dictionaries), 'quick-model-panel: locale');
    const readQuota = createQuotaReader?.(ctx);
    const storage = { getItem: k => window.localStorage.getItem(k), setItem: (k,v) => window.localStorage.setItem(k,v) };
    const favStore = sharedFavorites(storage, createFavorites);
    const language = panelLanguage(storage);
    const effortStore = sharedModelEfforts(storage, createModelEfforts);
    const form = ctx.configForms.get(NS);
    const settingsForm = { subscribe: fn => form.subscribe(fn), getSnapshot: () => form.getSnapshot(), set: (field, value) => form.set(field, value) };
    ctx.effect(() => {
      const listener = e => {
        if (e.key === LANGUAGE_KEY || e.key === null) language.update(e.newValue);
        if (e.key === FAVORITES_KEY || e.key === null) favStore.refresh();
        if (e.key === MODEL_EFFORTS_KEY || e.key === null) effortStore.refresh();
      };
      window.addEventListener('storage', listener); return () => window.removeEventListener('storage', listener);
    }, 'quick-model-panel: browser favorites');
    function StyledSeat(props) { return h(React.Fragment, null, h('style', null, css), h(Seat, props)); }
    ctx.slots.inject(SEAT, () => ctx.slots.register({ name: SEAT, locale: NS, priority: -100,
      inject: sid => ({ dir: ctx.modelDirectories.directoryFor(sid), isRoot: () => ctx.sessions.subagentAddress(sid) === undefined,
        setTeam: enabled => ctx.remote.agentTeams.setEnabled(sid, enabled), favStore, effortStore, settingsForm, readQuota, language }) }, StyledSeat));
  } };
}
module.exports = { createPlugin, effortState, sessionDepth, defaultName, readEfforts, sharedFavorites, sharedModelEfforts, saveModelEffort, currentEffortSelection, teamDecision, panelLanguage, LANGUAGE_KEY };
