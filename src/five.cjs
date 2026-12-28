'use strict';

// 保留原生顺序和下标；跟随、关闭只进下拉，禁用强度仍占刻度。
function fiveSlots(levels) {
  const slots = [], extras = [];
  levels.forEach(({ id }, i) => {
    if (id === null || id === '' || /^(off|none|disabled)$/i.test(id)) extras.push(i);
    else slots.push(i);
  });
  return { slots, extras };
}

function writable(levels, i, disabled) {
  return !disabled && !!levels[i] && !levels[i].disabled;
}

function activeSlot(slots, levels, index, stopped) {
  return stopped || !writable(levels,index) ? -1 : slots.indexOf(index);
}

function nextSlot(slots, current, key, levels) {
  const forward = ['ArrowRight','ArrowUp','PageUp','Home'].includes(key);
  const start = key === 'Home' ? -1 : key === 'End' || (current < 0 && !forward) ? slots.length : current;
  const step = forward ? 1 : -1;
  for (let pos=start+step; pos>=0 && pos<slots.length; pos+=step)
    if (writable(levels,slots[pos])) return pos;
  return -1;
}

function pointerSlot(x, left, width, count) {
  if (!count || width <= 0) return -1;
  const pos = Math.round(((x-left)*100/width-10)*(count-1)/80);
  return Math.max(0, Math.min(count-1, pos));
}

// 指针与刻度共用 10%–90% 区间；单档居中，五档保留原来的 20% 列宽。
function trackGeometry(count) {
  const step = count <= 1 ? 0 : 80/(count-1);
  const width = step ? Math.min(step,20) : 100;
  return { width, segment:step ? step/width*100 : 80, offset:pos=>step ? pos*step-40 : 0 };
}

function createFive(React) {
  const { createElement:h, useRef, useState, useEffect } = React;
  function Five({ id, name, levels, index, disabled, compact, inherited, stopped, preview, commit, cancel, t, retainedLabel }) {
    const { slots } = fiveSlots(levels);
    const active = activeSlot(slots,levels,index,stopped);
    const drag = useRef(null), timer = useRef(null);
    const [error, setError] = useState('');
    const errorId = React.useId();
    const signature = JSON.stringify(levels.map(x=>[x.id,x.disabled]));
    useEffect(() => () => clearTimeout(timer.current), []);
    useEffect(() => { drag.current = null; setError(''); }, [signature, disabled, name, t]);
    if (!slots.length) return null;
    function reject(pos) {
      cancel(); clearTimeout(timer.current);
      setError(levels[slots[pos]].label + ' · ' + t('qmp.unsupportedDepth'));
      timer.current = setTimeout(() => setError(''), 2400);
    }
    function select(pos) {
      if (disabled) return;
      const i = slots[pos];
      if (i === undefined) { cancel(); return; }
      if (!writable(levels,i)) { reject(pos); return; }
      setError(''); preview(i); commit();
    }
    function position(e) {
      const box = e.currentTarget.getBoundingClientRect();
      return pointerSlot(e.clientX,box.left,box.width,slots.length);
    }
    function move(e) {
      if (disabled || drag.current !== e.pointerId) return;
      const i = slots[position(e)];
      if (writable(levels,i)) preview(i);
    }
    function end(e) {
      if (drag.current !== e.pointerId) return;
      drag.current = null;
      if (disabled || e.type !== 'pointerup') { cancel(); return; }
      select(position(e));
    }
    function keyboard(e) {
      if (disabled || !/^(ArrowLeft|ArrowRight|ArrowUp|ArrowDown|PageUp|PageDown|Home|End)$/.test(e.key)) return;
      e.preventDefault();
      const pos = nextSlot(slots,active,e.key,levels);
      if (pos >= 0) select(pos);
      else {
        const forward = ['ArrowRight','ArrowUp','PageUp','Home'].includes(e.key);
        const blocked = active < 0 || e.key === 'Home' || e.key === 'End'
          ? (forward ? 0 : slots.length-1) : active + (forward ? 1 : -1);
        if (levels[slots[blocked]]?.disabled) reject(blocked);
      }
    }
    const { width, segment, offset } = trackGeometry(slots.length);
    return h('div', { className: 'dsh-qmp-five' + (compact ? ' is-compact' : '') },
      h('div', { className:'dsh-qmp-scale'+(stopped?' is-stopped':''), role:'group', 'aria-label':name,
        style:{'--qmp-segment':segment+'%'},
        onPointerDown:e=>{
          if (disabled || e.button !== 0 || drag.current !== null) return;
          e.currentTarget.setPointerCapture(e.pointerId); drag.current=e.pointerId; setError(''); move(e);
        }, onPointerMove:move, onPointerUp:end, onPointerCancel:end, onLostPointerCapture:end },
        h('input', { id, type:'range', min:0, max:slots.length-1, step:1, value:Math.max(0,active), disabled,
          'aria-describedby':error ? errorId : undefined,
          'aria-label':name, 'aria-valuetext':stopped ? t('host.off') : levels[index]?.label || retainedLabel || '—',
          onKeyDown:keyboard, onChange:e=>select(Number(e.target.value)) }),
        slots.map((i,pos)=>{
          const { label, disabled:missing } = levels[i];
          return h('span',{key:pos,'aria-disabled':!!(missing||disabled),'aria-label':label,
            style:{left:offset(pos)+'%',width:width+'%'},
            className:'dsh-qmp-stop'+(missing?' is-missing':'')+(pos===active?' is-active'+(inherited?' is-inherited':''):''),
            title:label}, h('i',null),compact?null:h('span',null,label));
        })),
      h('span',{id:errorId,role:'status','aria-atomic':true,className:error?'dsh-qmp-depth-error':'dsh-qmp-sr-only'},error));
  }
  Five.Value = function Value({ levels, index, menuIndex=index, label=levels[index]?.label, title=label, name, disabled, change }) {
    if (levels.length < 2)
      return h('span', { className:'dsh-qmp-effort-value', title }, label);
    return h('span', { className:'dsh-qmp-effort-value dsh-qmp-choice', title },
      h('span', null, label),
      h('select', { 'aria-label':name, value:menuIndex, disabled, onChange:e=>{
        const i = Number(e.target.value);
        if (writable(levels,i,disabled)) change(i);
      } },
        menuIndex < 0 && h('option', { value:menuIndex, disabled:true }, label),
        levels.map(({ label, disabled },i)=>h('option',{key:i,value:i,disabled},label))));
  };
  return Five;
}
module.exports = { fiveSlots, writable, activeSlot, nextSlot, pointerSlot, trackGeometry, createFive };
