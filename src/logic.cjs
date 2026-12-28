'use strict';

const FAVORITES_KEY = 'dsh-quick-model-panel.favorites.v1';
const MODEL_EFFORTS_KEY = 'dsh-quick-model-panel.model-efforts.v1';
const MAX_FAVORITES = 7;
const text = value => typeof value === 'string' && value.trim().length > 0;
const pairOf = value => value && text(value.provider) && text(value.id)
  ? { provider: value.provider, id: value.id } : null;
const equal = (a, b) => a.provider === b.provider && a.id === b.id;
const copyPairs = pairs => pairs.map(pair => ({ ...pair }));

/** Native ModelProviderGroup[] -> flat records; raw retains exact catalog metadata. */
function normalizeModels(groups) {
  const result = [];
  const seen = new Set();
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group || !text(group.id) || !Array.isArray(group.models)) continue;
    for (const raw of group.models) {
      if (!raw || !text(raw.id)) continue;
      // 二元组编码避免同名跨 provider、分隔符碰撞导致模型被误合并。
      const key = JSON.stringify([group.id, raw.id]);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ provider: group.id, id: raw.id,
        name: text(raw.name) ? raw.name : raw.id,
        providerName: text(group.name) ? group.name : group.id, raw });
    }
  }
  return result;
}

/** Host supplies localized names; native efforts are {id,name} objects, not string enums. */
function levelsFor(model) {
  if (model?.depth) return model.depth.levels;
  const efforts = model?.raw?.reasoning?.efforts;
  const result = [];
  const seen = new Set();
  for (const effort of Array.isArray(efforts) ? efforts : []) {
    if (!effort || !text(effort.id) || seen.has(effort.id)) continue;
    seen.add(effort.id);
    result.push({ id: effort.id, label: text(effort.name) ? effort.name : effort.id });
  }
  return result;
}

// 显示集合必须完整覆盖渠道。只按原始 ID 比较，不推断别名，也不添加关闭能力。
function displayLevels(native, order) {
  if (!native.length || !order?.length) return native;
  const available = new Set(native.map(level => level.id));
  if (native.some(level => !order.includes(level.id))) return native;
  return order.filter(id => id !== 'off' || available.has(id)).map(id =>
    ({ id, label:id, ...(!available.has(id) ? {disabled:true} : {}) }));
}

function checkedModel(model, order) {
  const native = levelsFor({raw:model.raw});
  const levels = displayLevels(native, order);
  const id = model.raw?.reasoning?.defaultEffort;
  const fallback = native.some(level => level.id === id) ? id : undefined;
  return { ...model, depth:{ levels, fallback, order, source:levels === native ? 'host.dshCatalog' : 'host.enumCatalog', notice:'qmp.noEffort' } };
}

// 展示档位时区分已保存的档位和当前模型声明的默认档位。
function resolveEffort(model, currentEffort) {
  const levels = levelsFor(model);
  const supports = id => levels.some(level => !level.disabled && level.id === id);
  const advertised = model?.depth ? model.depth.fallback : model?.raw?.reasoning?.defaultEffort;
  const fallback = supports(advertised) ? advertised : undefined;
  return { levels, fallback, effective: supports(currentEffort) ? currentEffort : fallback };
}

function selectionFor(model, preferredEffort) {
  const pair = pairOf(model);
  if (!pair) throw new TypeError('A model requires non-empty provider and id');
  // 跨模型偏好只在目标模型支持时覆盖；否则提交目标模型声明的有效默认档，与原生选模型一致。
  const { effective } = resolveEffort(model, preferredEffort);
  return { provider: pair.provider, model: pair.id, ...(effective === undefined ? {} : { reasoningEffort: effective }) };
}

// 通用偏好使用各渠道真正可选的并集，不让单个模型的灰点变成可选项。
function effortOptions(models, savedEffort) {
  const options = new Map();
  for (const model of models) for (const level of levelsFor(model)) {
    if (level.disabled) continue;
    // ID 是 DSH 的真实档位标识；跨渠道同一个 ID 只出现一次。
    if (!options.has(level.id)) options.set(level.id, level);
  }
  const levels = displayLevels([...options.values()], models[0]?.depth?.order);
  if (savedEffort && !levels.some(x => x.id === savedEffort)) levels.push({id:savedEffort,label:savedEffort,disabled:true});
  return levels;
}

// 单模型偏好优先；null 是明确的“模型默认”，旧档位不再受支持时继续回退到跨模型偏好/目标默认。
function preferredEffort(model, local, global) {
  const { levels, fallback } = resolveEffort(model);
  const supports = id => levels.some(level => !level.disabled && level.id === id);
  if (local !== undefined) {
    if (local === null) return { levelId: fallback ?? null, source: 'model' };
    if (typeof local === 'string' && supports(local)) return { levelId: local, source: 'model' };
  }
  if (typeof global === 'string' && supports(global)) return { levelId: global, source: 'global' };
  return { levelId: fallback ?? null, source: 'default' };
}

function selectionForModelEffort(model, local, global) {
  const choice = preferredEffort(model, local, global);
  // 未指定就让 DSH 解析；不能把渠道默认值写成一次手动选择。
  if (model?.depth && (choice.source === 'default' || local === null))
    return { provider:model.provider, model:model.id };
  return selectionFor(model, choice.levelId);
}

/**
 * 宽面板始终展示下次切换到此模型时使用的偏好；当前会话的实际档位只在主面板和摘要中显示。
 * overridden 只表示该模型有本地偏好记录（显式 null 也算），供界面提供重置入口。
 */
function modelEffortState(model, { local, global, defaultLabel = 'Default' } = {}) {
  const { levels: real, fallback } = resolveEffort(model);
  const overridden = local !== undefined;
  if (!real.length) return { levels: [], index: -1, overridden };
  const levels = fallback === undefined ? [{ id: null, label: defaultLabel }, ...real] : real.slice();
  const levelId = preferredEffort(model, local, global).levelId;
  return { levels, index: levels.findIndex(level => level.id === levelId), overridden };
}

/**
 * 按 provider+模型 ID 保存单模型档位；值只能是真实档位字符串或 null（明确使用模型默认）。
 * 读取失败不覆盖缓存，写入失败不发布半成品；损坏的旧内容等下一次显式写入时再修复。
 */
function createModelEfforts(storage, key = MODEL_EFFORTS_KEY) {
  if (!text(key)) throw new TypeError('A non-empty storage key is required');
  let last = [];
  const copy = entries => entries.map(entry => ({ provider: entry.provider, id: entry.id, levelId: entry.levelId }));
  const result = (ok, status, entries, persisted = false) => ({ ok, status, efforts: copy(entries), persisted });
  function load() {
    let raw;
    try { raw = storage.getItem(key); }
    catch { return { ok: false, status: 'storage-error', efforts: copy(last) }; }
    if (raw === null) {
      last = [];
      return { ok: true, efforts: [] };
    }
    let entries = [];
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.version === 1 && Array.isArray(parsed.efforts)) {
        for (const candidate of parsed.efforts) {
          const pair = pairOf(candidate);
          if (!pair || !(candidate.levelId === null || text(candidate.levelId))) continue;
          const index = entries.findIndex(entry => equal(entry, pair));
          if (index === -1) entries.push({ ...pair, levelId: candidate.levelId });
          else entries[index] = { ...pair, levelId: candidate.levelId };
        }
      }
    } catch { entries = []; }
    last = copy(entries);
    return { ok: true, efforts: entries };
  }
  function save(entries, status) {
    try { storage.setItem(key, JSON.stringify({ version: 1, efforts: entries })); }
    catch { return result(false, 'storage-error', last); }
    last = copy(entries);
    return result(true, status, entries, true);
  }
  function valueOf(entries, pair) {
    return entries.find(entry => equal(entry, pair))?.levelId;
  }
  return {
    read() {
      const state = load();
      return copy(state.efforts);
    },
    get(model) {
      const pair = pairOf(model);
      if (!pair) return undefined;
      return valueOf(load().efforts, pair);
    },
    set(model, levelId) {
      const pair = pairOf(model);
      if (!pair) return result(false, 'invalid-model', last);
      if (!(levelId === null || text(levelId))) return result(false, 'invalid-level', last);
      const state = load();
      if (!state.ok) return result(false, 'storage-error', state.efforts);
      const index = state.efforts.findIndex(entry => equal(entry, pair));
      if (index !== -1 && state.efforts[index].levelId === levelId) {
        return result(true, 'unchanged', state.efforts);
      }
      const entries = copy(state.efforts);
      if (index === -1) entries.push({ ...pair, levelId });
      else entries[index] = { ...pair, levelId };
      return save(entries, index === -1 ? 'added' : 'updated');
    },
    reset(model) {
      const pair = pairOf(model);
      if (!pair) return result(false, 'invalid-model', last);
      const state = load();
      if (!state.ok) return result(false, 'storage-error', state.efforts);
      const index = state.efforts.findIndex(entry => equal(entry, pair));
      if (index === -1) return result(true, 'absent', state.efforts);
      return save(state.efforts.filter((_, i) => i !== index), 'removed');
    },
  };
}

/**
 * storage: localStorage-compatible getItem/setItem. No global localStorage access.
 * read(): detached pairs. Mutations: {ok,status,pairs,persisted}.
 * Stored envelope: {version:1,seeded:true,pairs:[{provider,id}]}.
 * status: seeded/already-seeded/added/removed/replaced/full/stale-replacement/
 *         moved/unchanged/stale-order/invalid-model/invalid-edge/storage-error.
 * No implicit eviction; move(sourcePair, targetPair, edge='before') uses exact pairs.
 */
function createFavorites(storage, key = FAVORITES_KEY) {
  if (!text(key)) throw new TypeError('A non-empty storage key is required');
  let last = { seeded: false, pairs: [] };
  function load() {
    let raw;
    try { raw = storage.getItem(key); }
    catch { return { ...last, failed: true }; }
    if (raw === null) {
      last = { seeded: false, pairs: [] };
      return last;
    }
    // 已存在但损坏的状态也视为初始化过，防止空收藏被偷偷补回。
    let state = { seeded: true, pairs: [] };
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.version === 1 && Array.isArray(parsed.pairs) && parsed.pairs.length <= MAX_FAVORITES) {
        const pairs = [];
        for (const candidate of parsed.pairs) {
          const pair = pairOf(candidate);
          if (pair && !pairs.some(p => equal(p, pair))) pairs.push(pair);
        }
        state = { seeded: true, pairs };
      }
    } catch { /* 损坏内容不自动覆盖；下次显式收藏操作才修复。 */ }
    last = state;
    return state;
  }
  function result(ok, status, state, persisted = false) {
    return { ok, status, pairs: copyPairs(state.pairs), persisted };
  }
  function save(pairs, status, before) {
    const state = { seeded: true, pairs };
    try { storage.setItem(key, JSON.stringify({ version: 1, ...state })); }
    catch { return result(false, 'storage-error', before); }
    last = state;
    return result(true, status, state, true);
  }
  return {
    read() { return copyPairs(load().pairs); },
    seed(currentPair) {
      const state = load();
      if (state.failed) return result(false, 'storage-error', state);
      if (state.seeded) return result(true, 'already-seeded', state);
      const pair = pairOf(currentPair);
      // 当前模型尚未加载时不消耗唯一 seed 机会。
      if (!pair) return result(false, 'invalid-model', state);
      return save([pair], 'seeded', state);
    },
    toggle(model, replacePair) {
      // 每次从 storage 重读，避免另一个会话变更后用闭包旧快照覆盖。
      const state = load();
      if (state.failed) return result(false, 'storage-error', state);
      const pair = pairOf(model);
      if (!pair) return result(false, 'invalid-model', state);
      const index = state.pairs.findIndex(p => equal(p, pair));
      if (replacePair !== undefined) {
        // 显式替换不是普通 toggle：另一会话已收藏新目标时，旧弹窗不能把它反向删除。
        if (index !== -1) return result(false, 'stale-replacement', state);
        const replacement = pairOf(replacePair);
        const target = replacement ? state.pairs.findIndex(p => equal(p, replacement)) : -1;
        // 替换弹窗打开后另一会话可能已删除目标；不能退化为按位置或任意淘汰。
        if (target === -1) return result(false, 'stale-replacement', state);
        return save(state.pairs.map((p, i) => i === target ? pair : p), 'replaced', state);
      }
      if (index !== -1) return save(state.pairs.filter((_, i) => i !== index), 'removed', state);
      if (state.pairs.length >= MAX_FAVORITES) return result(false, 'full', state);
      return save([...state.pairs, pair], 'added', state);
    },
    move(sourcePair, targetPair, edge = 'before') {
      // 拖动期间其他会话可能增删收藏：只移动最新状态中的精确二元组，不保存旧列表。
      const state = load();
      if (state.failed) return result(false, 'storage-error', state);
      const source = pairOf(sourcePair), target = pairOf(targetPair);
      if (!source || !target) return result(false, 'invalid-model', state);
      if (edge !== 'before' && edge !== 'after') return result(false, 'invalid-edge', state);
      const sourceIndex = state.pairs.findIndex(p => equal(p, source));
      const targetIndex = state.pairs.findIndex(p => equal(p, target));
      if (sourceIndex === -1 || targetIndex === -1) return result(false, 'stale-order', state);
      if (sourceIndex === targetIndex) return result(true, 'unchanged', state);
      const pairs = state.pairs.filter((_, i) => i !== sourceIndex);
      // 移除源后重新定位目标，避免向下拖动时插入位置偏移一项。
      const insertion = pairs.findIndex(p => equal(p, target)) + (edge === 'after' ? 1 : 0);
      pairs.splice(insertion, 0, state.pairs[sourceIndex]);
      if (pairs.every((pair, i) => equal(pair, state.pairs[i]))) return result(true, 'unchanged', state);
      return save(pairs, 'moved', state);
    },
  };
}

module.exports = { FAVORITES_KEY, MODEL_EFFORTS_KEY, MAX_FAVORITES, normalizeModels, checkedModel, levelsFor, resolveEffort, selectionFor, effortOptions, createFavorites,
  preferredEffort, selectionForModelEffort, modelEffortState, createModelEfforts };
