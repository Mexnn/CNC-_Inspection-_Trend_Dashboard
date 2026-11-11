import { AdminSelect, type AdminSelectOption } from '../../components/AdminSelect';
export type FilterOption = AdminSelectOption;
/** Backward-compatible System Errors Select using the shared Admin control. */
export function SystemErrorSelect(props: {
 label:string;value:string;options:readonly FilterOption[];onChange:(value:string)=>void;
}) { return <AdminSelect {...props}/>; }
