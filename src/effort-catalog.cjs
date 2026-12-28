'use strict';
const Schema = require('@deepseek-ai/schemastery');

// 与 DSH 模型设置页使用同一份字典键。只返回枚举，不传输渠道配置。
function schemaLevels(ctx) {
  try {
    const views = ctx.get('settings')?.describe({ redactSecrets:true });
    const schema = views?.find(n => n.ns === 'llm-pi-ai')?.schema;
    if (!schema) return [];
    const field = new Schema(schema).dict.providers.inner.dict.models.inner.dict.reasoningEfforts;
    const keys = field.list.find(item => item.type === 'dict').sKey.list;
    const ids = keys.map(key => key.value);
    return ids.every(id => typeof id === 'string' && id.trim()) && new Set(ids).size === ids.length ? ids : [];
  } catch {
    ctx.logger?.warn('quick model panel: using provider levels without DSH schema');
    return [];
  }
}

function register(ctx, ownsModel) {
  const routes = ctx.get?.('connection')?.fetch;
  if (typeof routes?.register !== 'function') return;
  ctx.effect(() => routes.register({ path:'/api/quick-model-panel/efforts', methods:['POST'],
    requestBody:'buffered', fetch:async req => {
      const id = ownsModel && await req.text();
      const inherited = id && ownsModel(id);
      return Response.json({ order:schemaLevels(ctx), ...(inherited ? { inherited:true } : {}) },
        {headers:{'Cache-Control':'no-store'}});
    } }));
}
module.exports = { register };
