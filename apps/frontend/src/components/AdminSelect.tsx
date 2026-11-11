import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import './admin-select.css';

export type AdminSelectOption = { value: string; label: string };
type Props = { label: string; value: string; options: readonly AdminSelectOption[]; onChange: (value:string)=>void; disabled?:boolean; id?:string };

export function AdminSelect({label,value,options,onChange,disabled=false,id}:Props){
 const [open,setOpen]=useState(false),[active,setActive]=useState(0);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const optionRefs=useRef<Array<HTMLButtonElement|null>>([]);
 const menuId=useId();
 const current=Math.max(0,options.findIndex(option=>option.value===value));
 const chosen=options[current]??options[0];
 useEffect(()=>{
  if(!open)return;
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);trigger.current?.focus();}};
  document.addEventListener('pointerdown',outside);
  document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
 },[open]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 function start(index=current){
  if(disabled||!options.length)return;
  const next=Math.max(0,Math.min(options.length-1,index));
  setActive(next);setOpen(true);requestAnimationFrame(()=>optionRefs.current[next]?.focus());
 }
 function pick(index:number){
  const item=options[index];if(!item||disabled)return;
  onChange(item.value);setOpen(false);trigger.current?.focus();
 }
 function onKeys(event:React.KeyboardEvent){
  if(disabled||!options.length)return;
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault();
   const delta=event.key==='ArrowDown'?1:-1;
   const next=open?(active+delta+options.length)%options.length:Math.max(0,Math.min(options.length-1,current+delta));
   start(next);
  }else if(open&&event.key==='Home'){event.preventDefault();start(0);}
   else if(open&&event.key==='End'){event.preventDefault();start(options.length-1);}
   else if(open&&(event.key==='Enter'||event.key===' ')&&event.target!==trigger.current){event.preventDefault();pick(active);}
 }
 return <div className="admin-select-field">
  <span className="admin-select-label">{label}</span>
  <div className={'admin-select-root'+(open?' is-open':'')} ref={root} onKeyDown={onKeys}>
   <button id={id} type="button" ref={trigger} className="admin-select-trigger"
    aria-label={label} aria-haspopup="listbox" aria-controls={menuId} aria-expanded={open}
    disabled={disabled} onClick={()=>open?setOpen(false):start()}>
    <span>{chosen?.label??'ทั้งหมด'}</span><ChevronDown size={17} aria-hidden="true"/>
   </button>
   {open&&<div id={menuId} className="admin-select-menu" role="listbox" aria-label={label}>
    {options.map((option,index)=><button key={option.value} type="button" role="option" aria-selected={option.value===value}
     ref={node=>{optionRefs.current[index]=node;}}
     className={'admin-select-option'+(option.value===value?' is-selected':'')}
     onFocus={()=>setActive(index)} onMouseEnter={()=>setActive(index)} onClick={()=>pick(index)}>
     <span>{option.label}</span>{option.value===value&&<Check size={16} aria-hidden="true"/>}
    </button>)}
   </div>}
  </div>
 </div>;
}
