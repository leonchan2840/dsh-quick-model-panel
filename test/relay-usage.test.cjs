'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { relayMeters, queryRelay, registerRelayUsage } = require('../src/relay-usage.cjs');
const status = { quota_per_unit: 1000, quota_display_type: 'USD' };
function fixture(baseURL = 'https://relay.example/v1/') {
  const profile = { baseURL, apiKeyEnv: 'test-ref' }, calls = [];
  const services = { settings: { describe: opts => opts.redactSecrets && [{ns:'custom',value:{providers:{abc:profile}}}] },
    credentials: { resolve: async ref => { calls.push(ref); return {value:'fixture'}; } } };
  const ctx = { get:k=>services[k], llm:{listConfigurableProviders:()=>[{provider:'abc', settingsNs:'custom',settingsPath:['providers','abc']}]}};
  return {ctx,calls};
}
test('custom IDs use their configured HTTPS origin; public status before scoped quota',async()=>{
  const {ctx,calls}=fixture();
  const answer=await queryRelay(ctx,'abc',async(url,opts)=>{
    calls.push([url,opts.redirect,opts.headers?.Authorization]);
    return Response.json(url.endsWith('status')?{success:true,data:status}:{data:{object:'token_usage',unlimited_quota:true,total_available:-1000,total_used:9876,user_quota:{total_available:2500,total_used:0},name:'private'}});
  });
  assert.deepEqual(calls,[['https://relay.example/api/status','error',undefined],'test-ref',['https://relay.example/api/usage/token/','error','Bearer fixture']]);
  assert.deepEqual(answer,{status:'ready',meters:[{label:'qmp.relayBalance',value:'$2.50'},{label:'qmp.relayUsed',value:'$0.00'},{label:'qmp.keyUsed',value:'$9.88'}]});
});
test('unsupported sites never receive authorization or trigger further attempts',async()=>{
  for (const response of [new Response('not found',{status:404}),Response.json({success:true,data:{}}),new Response('<html>')]) {
    const {ctx,calls}=fixture();
    const result=await queryRelay(ctx,'abc',async(url,opt)=>{calls.push(opt.headers);return response});
    assert.deepEqual(result,{status:'noQuota'});assert.deepEqual(calls,[undefined]);
  }
});
test('unknown provider, legacy host and ambiguous paths send nothing',async()=>{
  let n=0;const request=()=>{n++};
  for(const base of ['https://example.org/a/v1','http://example.org','https://example.org/?foo=bar'])
    assert.equal((await queryRelay(fixture(base).ctx,'abc',request)).status,'noQuota');
  await queryRelay(fixture().ctx,'https://example.org',request); await queryRelay({},'abc',request);assert.equal(n,0);
  registerRelayUsage({get:()=>undefined});
});
test('finite key quota remains separate from account; no invented currency or missing values',()=>{
  assert.deepEqual(relayMeters({object:'token_usage',unlimited_quota:false,total_available:15,total_used:30,expires_at:1800000000},{quota_per_unit:1000}),
    [{label:'qmp.keyUsedUnits',value:'30'}]);
  assert.deepEqual(relayMeters({object:'token_usage',total_available:500},status),[]);
  assert.deepEqual(relayMeters({object:'other',user_quota:{total_available:50}},status),[]);
});
test('owner route returns only status on old or missing provider configurations',async()=>{
  let route;registerRelayUsage({effect:fn=>fn(),get:()=>({fetch:{register:r=>{route=r}}})});
  const response=await route.fetch(new Request('https://example.org'+route.path,{method:'POST',body:'unknown'}));
  assert.deepEqual(await response.json(),{status:'noQuota'});assert.equal(response.headers.get('cache-control'),'no-store');
});
