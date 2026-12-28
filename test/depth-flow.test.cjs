'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkedModel, resolveEffort, modelEffortState, effortOptions, selectionForModelEffort } = require('../src/logic.cjs');
const { currentEffortSelection, sessionDepth, defaultName, saveModelEffort } = require('../src/host-view.cjs');
const { preferenceControls } = require('../src/expanded.cjs');
const { fiveSlots, activeSlot } = require('../src/five.cjs');
const t = k => require('../src/host-locales.json').zh[k] ?? require('../src/view-locales.json').zh[k];
const order=['off','minimal','low','medium','high','xhigh','max'];
const model=(provider,ids,defaultEffort,scale=order)=>checkedModel({provider,id:'same',raw:{reasoning:{efforts:ids.map(id=>({id,name:'渠道-'+id})),defaultEffort}}},scale);
const main=(m,id,inherited=false)=>sessionDepth(m,{reasoningEffort:id},resolveEffort,t,inherited);
const position=s=>activeSlot(fiveSlots(s.levels).slots,s.levels,s.index,s.stopped);
const current=m=>({provider:m.provider,model:m.id});

test('Astra 三渠道显示同样六个强度，分别按配置启用，off 不变为滑块点',()=>{
  for(const [p,ids] of [['relay-a',['low','medium','high']],['relay-b',['off','low','medium','high']],['relay-c',['low','medium','high','xhigh']]]) {
    const m=model(p,ids),s=main(m,'medium');
    assert.deepEqual(fiveSlots(s.levels).slots.map(i=>s.levels[i].label),order.slice(1));
    assert.equal(position(s),2);
    assert.deepEqual(s.levels.filter(x=>x.id&&!x.disabled).map(x=>x.id),ids);
    const wide=preferenceControls(modelEffortState(m,{local:'medium'}),'默认');
    assert.equal(!!wide.off,p==='relay-b');assert.equal(wide.menu.length,7);assert.equal(wide.current.id,'medium');
  }
});

test('任何非枚举 ID 都回退到整个渠道原始顺序和名称，不转换别名',()=>{
  for(const ids of [['high','extra-high','low'],['max','LOW'],['ultra','标准','low'],['none','high']]){
    const m=model('relay',ids);
    assert.deepEqual(m.depth.levels,ids.map(id=>({id,label:'渠道-'+id})));
    assert.equal(main(m,ids[0]).levels[1].label,'渠道-'+ids[0]);
  }
});

test('没有枚举用渠道名称；没有可用档位不生成滑块',()=>{
  assert.deepEqual(model('relay-a',['low','high'],undefined,[]).depth.levels.map(x=>x.label),['渠道-low','渠道-high']);
  assert.deepEqual(main(model('empty',[])).levels,[]);
  assert.equal(main(model('empty',[])).defaultLabel,undefined);
});

test('灰点不能保存、写当前会话、跨模型应用或变成可写通用偏好',()=>{
  const m=model('relay-a',['low','high']);
  for(const level of m.depth.levels.filter(x=>x.disabled)){
    assert.equal(currentEffortSelection(m,level,current(m)),null);
    assert.equal(saveModelEffort({},m,level.id,resolveEffort),false);
    assert.deepEqual(selectionForModelEffort(m,undefined,level.id),current(m));
  }
  assert.deepEqual(effortOptions([m]).filter(x=>!x.disabled).map(x=>x.id),['low','high']);
});

test('原生 Go 所有可选档位都能写入偏好和当前会话，不再按协议锁行',()=>{
  const m=model('opencode-go',order,'off');
  for(const level of m.depth.levels){
    const store={set:(target,id)=>({ok:target===m&&id===level.id})};
    assert.equal(saveModelEffort(store,m,level.id,resolveEffort),true);
    const choice={...current(m),reasoningEffort:level.id};
    assert.deepEqual(currentEffortSelection(m,level,current(m)),choice);
    assert.deepEqual(selectionForModelEffort(m,level.id,'low'),choice);
  }
});

test('关闭时没有亮点，宽版保留开关和菜单，主面板可以直接开启',()=>{
  const m=model('opencode-go',['off','low','high'],'off');
  const s=main(m,'off'),w=preferenceControls(modelEffortState(m,{local:'off'}),'默认（off）');
  assert.equal(position(s),-1);assert.equal(w.stopped,true);assert.equal(w.index,-1);
  assert.equal(w.firstOn.id,'low');assert.equal(w.menu[0].label,'默认（off）');
  assert.equal(currentEffortSelection(m,w.firstOn,current(m)).reasoningEffort,'low');
});

test('已知默认用默认（low），未知默认无亮点，手选同档仍是手选',()=>{
  const m=model('relay-b',['low','medium'],'low'),auto=main(m),manual=main(m,'low');
  assert.equal(auto.defaultLabel,'默认（low）');assert.equal(auto.levels[0].label,'默认（low）');
  assert.equal(auto.index,manual.index);assert.equal(manual.defaultLabel,undefined);
  assert.equal(manual.levels[manual.index].label,'low');assert.equal(manual.menuIndex,manual.index);
  assert.deepEqual(currentEffortSelection(m,manual.levels[0],current(m)),current(m));
  const unknown=main(model('opencode-go',['low','high']));
  assert.equal(unknown.defaultLabel,'默认');assert.equal(position(unknown),-1);
  assert.equal(main(m,'medium',true).defaultLabel,'默认（medium）');
  const wide=modelEffortState(m,{global:'medium'});
  assert.equal(defaultName(t,wide.levels[wide.index]),'默认（medium）');
  assert.deepEqual(selectionForModelEffort(m,undefined,undefined),current(m));
});

test('继承 off 与手选 off 使用不同菜单位置，默认项保留渠道默认值',()=>{
  const m=model('relay',['off','low'],'low');
  const auto=main(m,'off',true),manual=main(m,'off');
  assert.equal(auto.menuIndex,-1);assert.equal(auto.defaultLabel,'默认（off）');
  assert.equal(auto.levels[0].label,'默认（low）');assert.equal(manual.menuIndex,auto.index);
  assert.equal(currentEffortSelection(m,auto.levels[manual.menuIndex],current(m)).reasoningEffort,'off');
});

test('不在当前渠道的历史档位不冒充默认或点亮灰点',()=>{
  const s=main(model('relay-a',['low','high'],'low'),'max');
  assert.equal(s.retainedLabel,'max');assert.equal(s.defaultLabel,undefined);assert.equal(position(s),-1);
});
