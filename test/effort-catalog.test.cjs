'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const z = require('@deepseek-ai/schemastery');
const { register } = require('../src/effort-catalog.cjs');
const { readEfforts } = require('../src/host-view.cjs');

function endpoint(schema) {
  let route;
  register({effect:fn=>fn(),get(key){
    if(key==='connection')return {fetch:{register:r=>{route=r;}}};
    assert.equal(key,'settings');
    return {describe(opts){
      assert.deepEqual(opts,{redactSecrets:true});
      return [{ns:'llm-pi-ai',schema,value:{providers:{private:{}}}}];
    }};
  }});
  assert.deepEqual(route.methods,['POST']);
  return async(url,options)=>{
    assert.equal(url,route.path);assert.equal(options.method,'POST');assert.equal(options.body,undefined);
    const result=await route.fetch();assert.equal(result.headers.get('cache-control'),'no-store');
    assert.deepEqual(Object.keys(await result.clone().json()),['order']);return result;
  };
}

test('仅用 DSH 字典键，保留顺序和新 ID，不请求外部渠道目录',async t=>{
  const net=t.mock.method(global,'fetch',()=>{throw Error('unexpected network');});
  const ids=['off','low','Custom','high'];
  const reasoningEfforts=z.union([z.const(false),z.dict(z.string(),z.union(ids))]);
  const schema=z.object({providers:z.dict(z.object({models:z.array(z.object({reasoningEfforts}))}))}).toJSON();
  assert.deepEqual(await readEfforts(undefined,endpoint(schema)),{order:ids,inherited:false});
  assert.equal(net.mock.callCount(),0);
});

test('旧宿主缺枚举或结构不匹配时没有内置替代清单',async()=>{
  register({});
  for(const schema of [undefined,z.object({}).toJSON()])assert.deepEqual(await readEfforts(undefined,endpoint(schema)),{order:[],inherited:false});
  await assert.rejects(readEfforts(undefined,async()=>new Response(null,{status:403})),/catalog unavailable/);
});

test('来源核对只返回布尔标记，不回传会话标识与配置内容',async()=>{
  let route;
  register({effect:fn=>fn(),get:k=>k==='connection'?{fetch:{register:r=>{route=r;}}}:undefined},id=>id==='draft');
  const request=async(url,options)=>route.fetch(new Request('https://example.org'+url,options));
  assert.deepEqual(await readEfforts(undefined,request,'draft'),{order:[],inherited:true});
  assert.deepEqual(await readEfforts(undefined,request,'other'),{order:[],inherited:false});
});
