import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export type FilterOption = { value: string; label: string };
type Props = {
 label: string; value: string; options: readonly FilterOption[];
 onChange: (value: string) => void;
};

export function SystemErrorSelect({ label, value, options, onChange }: Props) {
 const [open, setOpen] = useState(false);
 const [active, setActive] = useState(0);
 const root = useRef<HTMLDivElement>(null);
 const trigger = useRef<HTMLButtonElement>(null);
 const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
 const menuId = useId();
 const current = Math.max(0, options.findIndex(option => option.value === value));
 const chosen = options[current] ?? options[0];

 useEffect(() => {
  if (!open) return;
  const handlePointer = (event: PointerEvent) => {
   if (!root.current?.contains(event.target as Node)) setOpen(false);
  };
  const handleEscape = (event: KeyboardEvent) => {
   if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
  };
  document.addEventListener('pointerdown', handlePointer);
  document.addEventListener('keydown', handleEscape);
  return () => {
   document.removeEventListener('pointerdown', handlePointer);
   document.removeEventListener('keydown', handleEscape);
  };
 }, [open]);

 const start = (index = current) => {
  const next = Math.max(0, Math.min(options.length - 1, index));
  setActive(next);
  setOpen(true);
  requestAnimationFrame(() => optionRefs.current[next]?.focus());
 };
 const pick = (index: number) => {
  const item = options[index];
  if (!item) return;
  onChange(item.value);
  setOpen(false);
  trigger.current?.focus();
 };
 const handleKeys = (event: React.KeyboardEvent) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
   event.preventDefault();
   const next = open ? (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
                     : Math.max(0, current + (event.key === 'ArrowDown' ? 1 : -1));
   start(next);
  } else if (event.key === 'Home' && open) {
   event.preventDefault(); start(0);
  } else if (event.key === 'End' && open) {
   event.preventDefault(); start(options.length - 1);
  } else if ((event.key === 'Enter' || event.key === ' ') && open && event.target !== trigger.current) {
   event.preventDefault(); pick(active);
  }
 };
 return <div className="system-filter-field">
  <span className="system-filter-label">{label}</span>
  <div className={'system-filter-select' + (open ? ' is-open' : '')} ref={root} onKeyDown={handleKeys}>
   <button ref={trigger} type="button" className="system-filter-trigger"
    aria-label={label} aria-haspopup="listbox" aria-controls={menuId} aria-expanded={open}
    onClick={() => open ? setOpen(false) : start()}>
    <span>{chosen?.label ?? 'ทั้งหมด'}</span>
    <ChevronDown size={17} aria-hidden="true" />
   </button>
   {open && <div id={menuId} role="listbox" aria-label={label} className="system-filter-menu">
    {options.map((option, index) => <button
     key={option.value} ref={element => { optionRefs.current[index] = element; }}
     type="button" role="option" aria-selected={option.value === value}
     className={'system-filter-option' + (option.value === value ? ' is-selected' : '')}
     onMouseEnter={() => setActive(index)}
     onFocus={() => setActive(index)}
     onClick={() => pick(index)}>
     <span>{option.label}</span>{option.value === value && <Check size={16} aria-hidden="true" />}
    </button>)}
   </div>}
  </div>
 </div>;
}
