'use strict';

// 只认目录声明的关闭档，不能把“由提供方决定”当成关闭。
function effortControls({ levels, index }) {
  const off = levels.find(level => /^(off|none|disabled)$/i.test(level.id));
  const choices = off ? levels.filter(level => level !== off) : levels;
  const current = levels[index];
  return { off, choices, current, stopped: !!off && current === off,
    index: choices.indexOf(current), firstOn: choices.find(level => level.id !== null && !level.disabled) };
}

function preferenceControls(state, followLabel) {
  const controls = effortControls(state);
  const { current, choices, stopped } = controls;
  const points = choices.filter(item => item.id !== null);
  const menu = [{id:null,label:followLabel}, ...points];
  const index = stopped || !current ? -1 : menu.findIndex(item => item.id === current.id);
  return { ...controls, menu, index, menuIndex:state.inherited ? 0 : index };
}

function channelModels(models, channel, favorites, term) {
  return models.filter(model => (channel === null
    ? favorites.some(pair => pair.provider === model.provider && pair.id === model.id)
    : !channel || model.provider === channel) &&
    [model.name, model.id, model.provider, model.providerName].join(' ').toLocaleLowerCase().includes(term));
}

const QUOTA_TTL_MS = 5 * 60 * 1000;
const QUOTA_ERROR_STATUS = { 'account metadata': 'accountMetadata', 'account transport': 'accountTransport',
  'account denied': 'accountDenied', 'account balance failed': 'accountFailed',
  'account balance protocol': 'accountProtocol' };

function isBalance(label) {
  return ['qmp.balance', 'qmp.bonus', 'qmp.relayBalance', 'qmp.relayBalanceUnits'].includes(label);
}

// 失败只保留具体原因，不携带可能过期的余额数字。
function quotaFailure(error) {
  return { status: QUOTA_ERROR_STATUS[error?.message] || 'accountService' };
}

// 成功结果最多展示五分钟；Go 任一查询时仍处于未来的重置时间会提前终止展示。
function quotaDeadline(data) {
  if (!Number.isFinite(data?.updatedAt) || !Array.isArray(data.meters) || !data.meters.length) return null;
  let deadline = data.updatedAt + QUOTA_TTL_MS;
  for (const meter of data.meters) {
    const reset = meter?.reset;
    if (Number.isFinite(reset) && reset > data.updatedAt && reset < deadline) deadline = reset;
  }
  return deadline;
}

function quotaExpired(data, now) {
  if (!Array.isArray(data?.meters) || !data.meters.length) return false;
  const deadline = quotaDeadline(data);
  return deadline === null || now >= deadline;
}

// 没有明确更新时间的余额按已过期处理，过期视图不暴露任何数字。
function quotaDisplay(data, now) {
  if (!data) return { kind: 'idle' };
  if (!data.meters?.length) return { kind: 'message', text: 'qmp.' + data.status };
  if (quotaExpired(data, now)) return { kind: 'expired', text: 'qmp.expired' };
  return { kind: 'meters', meters: data.meters };
}

async function fetchQuota(provider, readQuota, request = fetch) {
  const account = provider === 'deepseek-account', go = provider === 'opencode-go';
  try {
    if (account) {
      const meters = await readQuota(provider);
      return { status: meters.length ? 'ready' : 'unavailable', meters, updatedAt: Date.now() };
    }
    const response = await request(go ? '/api/quick-model-panel/go-usage' : '/api/quick-model-panel/relay-usage',
      { method: 'POST', redirect: 'error', body: go ? undefined : provider });
    if (!response.ok) throw new Error('usage unavailable');
    return { ...await response.json(), updatedAt: Date.now() };
  } catch (error) {
    return account ? quotaFailure(error) : { status: go ? 'failed' : 'noQuota' };
  }
}

// 生命周期与宽面板一致。只为新到的渠道补查，搜索和星标过滤不影响请求。
function createQuotaBatch(readQuota, publish, request) {
  const seen = new Set();
  async function refresh(provider) {
    seen.add(provider);
    publish(provider, { status: 'checking' });
    publish(provider, await fetchQuota(provider, readQuota, request));
  }
  return { sync(channels) {
    for (const { id } of channels) if (!seen.has(id)) void refresh(id);
  } };
}

function createExpanded(React, Sidebar, Five) {
  const QuotaContext = React.createContext(null);
  const { createElement: h, useState, useRef, useLayoutEffect, useEffect } = React;
  function icon(path) {
    return h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }));
  }
  const ModelEffort = React.memo(function ModelEffort({ model, store, getState, save, t }) {
    // 快照仅为这一行的原生档位 ID；其他模型偏好变化时 React 不重绘此行。
    const local = React.useSyncExternalStore(store.subscribe, () => store.get(model));
    const state = getState(model, local);
    const { menu, current, off, stopped, index, firstOn, menuIndex } = preferenceControls(state,state.defaultLabel);
    const [draft, setDraft] = useState(null);
    const editing = useRef(null), remembered = useRef(null);
    const signature = JSON.stringify(menu.map(item => [item.id,item.disabled]));
    function cancel() { editing.current = null; setDraft(null); }
    useLayoutEffect(() => {
      cancel();
      if (current && current.id !== null && !stopped) remembered.current = current.id;
    }, [signature, current?.id]);
    const resume = menu.find(item => !item.disabled && item.id !== null && item.id === remembered.current) || firstOn;
    const value = draft ?? index;
    const label = draft === null ? (current ? state.currentLabel ?? current.label : state.notice) : menu[value]?.label;
    const name = model.provider + ' · ' + model.name;
    const change = id => save(model, id);
    function commit() {
      const next = menu[editing.current];
      cancel();
      if (next && !next.disabled && (state.inherited || next.id !== current?.id)) change(next.id);
    }
    return h(React.Fragment, null,
      off && firstOn ? h('button', { type: 'button', className: 'dsh-qmp-team-toggle dsh-qmp-thinking', role: 'switch',
        'aria-label': t('qmp.thinking') + ': ' + name, 'aria-checked': !stopped, title:state.source,
        onClick: () => change(stopped ? resume.id : off.id) },
        h('span', { className: 'dsh-qmp-switch-track' }, h('span', { className: 'dsh-qmp-switch-thumb' }))) :
        h('span', { className: 'dsh-qmp-no-toggle', title: t('qmp.noToggle') }, '—'),
      h('div', { className: 'dsh-qmp-model-effort' },
        h(Five.Value, { levels:menu, index:value, menuIndex, label, name:t('qmp.effort') + ': ' + name,
          title:current ? label + '\n' + state.source : state.notice,
          disabled:!firstOn, change:i=>change(menu[i].id ?? undefined) }),
        menu.length > 1 ? h(Five, { compact:true, name:t('qmp.effort') + ': ' + name, levels:menu, index:value,
          inherited:state.inherited && draft === null, stopped,
          disabled:stopped || !firstOn, preview:i=>{ editing.current=i; setDraft(i); }, commit, cancel, t }) :
          h('span', { 'aria-hidden':true }),
        h('button', { type: 'button', className: 'dsh-qmp-icon dsh-qmp-reset', disabled: !state.overridden,
          title: t('qmp.reset'), 'aria-label': t('qmp.reset') + ': ' + name,
          onClick: () => change(undefined) }, icon('M4 5v6h6M4.5 10a8 8 0 1 1 1.5 7'))));
  });
  function Quota({ provider, t }) {
    const data = React.useContext(QuotaContext).get(provider);
    const [now, setNow] = useState(() => Date.now());
    const go = provider === 'opencode-go';
    const relay = !go && provider !== 'deepseek-account';
    // 到期只切换显示；切回页面或唤醒后重新核对时间。
    useEffect(() => {
      const deadline = quotaDeadline(data);
      if (deadline === null) return undefined;
      let timer;
      function check() {
        const current = Date.now();
        const remaining = deadline - current;
        setNow(current);
        clearTimeout(timer);
        if (remaining > 0) timer = setTimeout(check, remaining);
      }
      timer = setTimeout(check, Math.max(0, deadline - Date.now()));
      document.addEventListener('visibilitychange', check);
      window.addEventListener('focus', check);
      window.addEventListener('pageshow', check);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', check);
        window.removeEventListener('focus', check);
        window.removeEventListener('pageshow', check);
      };
    }, [data]);
    const view = quotaDisplay(data, now);
    if (!data || (relay && view.kind !== 'meters' && view.kind !== 'expired')) return null;
    if (view.kind !== 'meters') return h('span', { role: 'status', className: 'dsh-qmp-quota' }, t(view.text));
    return h('div', { role: 'status', className: 'dsh-qmp-quota dsh-qmp-amounts' },
      go ? t('qmp.remaining') : null,
      view.meters.map(({ label, value, percent, reset }, i) => h('span', { key: i, className: 'dsh-qmp-meter',
          title: reset ? t('qmp.resets') + ': ' + new Date(reset).toLocaleString(t('host.lang')) : undefined }, t(label),
          percent !== undefined && h('span', { className: 'dsh-qmp-gauge' }, h('span', { style: { width: percent + '%' } })),
          h('b', { className: isBalance(label) ? 'dsh-qmp-balance' : undefined }, value))));
  }
  function ChannelSection({ heading, children, name, forceOpen, jump, provider, t }) {
    const [collapsed, setCollapsed] = useState(false);
    // 仅主动点目录时展开；滚动经过折叠组不改变用户的收起状态。
    useLayoutEffect(() => {
      if (jump?.id === provider) setCollapsed(false);
    }, [jump, provider]);
    const open = forceOpen || !collapsed;
    return h('section', { className: 'dsh-qmp-channel', 'aria-label': name },
      h('header', { className: 'dsh-qmp-channel-heading' },
        h('button', { type: 'button', className: 'dsh-qmp-fold-toggle', 'aria-expanded': open,
          'aria-disabled': forceOpen, onClick: () => { if (!forceOpen) setCollapsed(!collapsed); } },
          heading, icon('M6 9l6 6 6-6')),
        h(Quota, { provider, t })),
      h('div', { className: 'dsh-qmp-fold' + (open ? ' is-open' : ''), 'aria-hidden': !open },
        h('div', null, children)));
  }
  function WideBody({ channels, readQuota, channel, onChannel, favoriteCount, t, children, summary, notice }) {
    const [results, setResults] = useState(() => new Map());
    const [batch] = useState(() => createQuotaBatch(readQuota, (id, data) =>
      setResults(prev => new Map(prev).set(id, data))));
    useEffect(() => { batch.sync(channels); }, [batch, channels]);
    return h(React.Fragment, null,
      h('div', { className: 'dsh-qmp-wide-body' },
        h(Sidebar, { channels, channel, onChannel, favoriteCount, t }),
        h('div', { className: 'dsh-qmp-catalog' }, h(QuotaContext.Provider, { value: results }, children))),
      h('footer', { className: 'dsh-qmp-wide-footer' },
        h('span', { title: summary }, t('qmp.current') + ' · ' + summary),
        notice ? h('span', { role: 'status' }, notice) : null));
  }
  return { icon, ModelEffort, ChannelSection, WideBody };
}
module.exports = { createExpanded, createQuotaBatch, channelModels, effortControls, preferenceControls, QUOTA_TTL_MS, isBalance, quotaFailure,
  quotaDeadline, quotaExpired, quotaDisplay };
