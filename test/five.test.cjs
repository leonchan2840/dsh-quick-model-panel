'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { fiveSlots, writable, activeSlot, nextSlot, pointerSlot, trackGeometry } = require('../src/five.cjs');
const source = require('node:fs').readFileSync(require.resolve('../src/five.cjs'),'utf8');
const levels = ids => ids.map(id=>({id,label:id ?? '跟随'}));
const native = levels([null,'max','off','minimal','custom']);
native[3] = { id:'minimal', label:'渠道的原名', disabled:true };
const {slots}=fiveSlots(native);

test('provider order and labels survive; only follow and off stay out of the track',()=>{
  assert.deepEqual(fiveSlots(levels([null,'','off','None','DISABLED','max','minimal','a','high','min'])),
    {slots:[5,6,7,8,9],extras:[0,1,2,3,4]});
  assert.deepEqual(slots.map(i=>native[i].label),['max','渠道的原名','custom']);
  assert.deepEqual(fiveSlots(levels([null,'off'])).slots,[]);
  assert.equal(activeSlot([],[],-1,false),-1);
  assert.match(source,/if \(!slots.length\) return null/);
});

test('1–7 stops align with click positions and span 80% including a single stop',()=>{
  for (let n=1;n<=7;n++) {
    const {width,segment,offset}=trackGeometry(n);
    assert.ok(Math.abs(segment*width/100*Math.max(1,n-1)-80)<1e-8);
    for(let pos=0;pos<n;pos++) {
      const x=50+offset(pos);
      assert.ok(Math.abs(x-(n===1 ? 50 : 10+80*pos/(n-1)))<1e-8);
      assert.equal(pointerSlot(100+x,100,100,n),pos);
    }
  }
  assert.equal(trackGeometry(5).width,20);
  assert.deepEqual([0,110,130,150,159.9,160,190,220].map(x=>pointerSlot(x,100,100,5)),[0,0,1,2,2,3,4,4]);
  assert.equal(pointerSlot(100,100,0,5),-1);
  assert.equal(pointerSlot(100,100,100,0),-1);
});

test('keyboard skips unavailable stops in either direction and handles inactive and blocked ranges',()=>{
  for(const key of ['ArrowRight','ArrowUp','PageUp','End']) assert.equal(nextSlot(slots,0,key,native),2);
  for(const key of ['ArrowLeft','ArrowDown','PageDown','Home']) assert.equal(nextSlot(slots,2,key,native),0);
  assert.equal(nextSlot(slots,-1,'ArrowRight',native),0);
  assert.equal(nextSlot(slots,-1,'ArrowLeft',native),2);
  assert.equal(nextSlot(slots,2,'ArrowRight',native),-1);
  assert.equal(nextSlot([3],-1,'Home',native),-1);
  assert.equal(nextSlot([],-1,'End',[]),-1);
});

test('disabled drag targets cannot preview or commit, and release reports the original label',()=>{
  const hit=x=>slots[pointerSlot(x,0,100,slots.length)];
  assert.deepEqual([10,50,90].map(hit),[1,3,4]);
  assert.deepEqual([10,50,90].map(x=>writable(native,hit(x))),[true,false,true]);
  assert.equal(activeSlot(slots,native,3,false),-1);
  assert.match(source,/if \(writable\(levels,i\)\) preview\(i\)/);
  assert.match(source,/if \(!writable\(levels,i\)\) \{ reject\(pos\); return; \}/);
  assert.match(source,/setError\(levels\[slots\[pos\]\].label .*qmp.unsupportedDepth/);
});

test('inherited mark applies only to the active stop and a same-position click still submits',()=>{
  const pos=activeSlot(slots,native,1,false);
  assert.equal(pos,pointerSlot(10,0,100,slots.length));
  assert.equal(writable(native,slots[pos]),true);
  assert.match(source,/pos===active\?' is-active'\+\(inherited\?' is-inherited'/);
  assert.match(source,/select\(position\(e\)\)/);
  assert.match(source,/preview\(i\); commit\(\)/);
});

test('stopped clears the mark but only disabled locks a supported point',()=>{
  assert.equal(activeSlot(slots,native,1,true),-1);
  assert.equal(activeSlot(slots,native,2,false),-1);
  assert.equal(activeSlot(slots,native,0,false),-1);
  assert.equal(writable(native,1,false),true);
  assert.equal(writable(native,1,true),false);
  assert.match(source,/stopped\?' is-stopped'/);
  assert.match(source,/function select\(pos\) \{\s*if \(disabled\) return;/);
});

test('menu keeps provider indices, independent selected index and disabled options',()=>{
  assert.deepEqual(native.map((_,i)=>writable(native,i)),[true,true,true,false,true]);
  assert.equal(writable(native,-1),false);
  assert.match(source,/menuIndex=index, label=levels\[index\]\?\.label, title=label/);
  assert.match(source,/value:menuIndex, disabled, onChange/);
  assert.match(source,/levels.map\(\(\{ label, disabled \},i\)=>h\('option',\{key:i,value:i,disabled\},label\)/);
  assert.match(source,/if \(writable\(levels,i,disabled\)\) change\(i\)/);
});
