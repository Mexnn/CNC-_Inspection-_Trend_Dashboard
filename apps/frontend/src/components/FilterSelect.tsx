import type { ComponentPropsWithoutRef } from 'react';
import './admin-select.css';
import './filter-select.css';

// Keep the browser's form, keyboard, touch and accessibility behavior while
// sharing the AdminSelect field styling across analysis pages.
export function FilterSelect(props: Omit<ComponentPropsWithoutRef<'select'>, 'className'>) {
  return <select {...props} className="admin-select-trigger filter-select" />;
}
