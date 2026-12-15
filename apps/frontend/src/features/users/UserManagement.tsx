import { readPreference, writePreference, record, textValue } from '../../lib/ui-preferences';
import { useEffect, useState } from 'react';
import { AlertCircle, Check, CircleCheck, Eye, History, Plus, RefreshCw, Search, ShieldCheck, Upload, UsersRound, X } from 'lucide-react';
import { AdminSelect } from '../../components/AdminSelect';
import type { User } from '../../lib/account-service';
import { filterUsers, paginateUsers, type UserFilters } from './user-filters';
import { UserListPagination } from './UserListPagination';
import './user-management-modern.css';

type Props = {
 userId?:string;
 users:User[]|null; loading:boolean; error:string|null; staleAt?:number|null;
 onRefresh:()=>void; onAdd:()=>void; onEdit:(user:User)=>void;
 onImport?:()=>void; onHistory?:()=>void;
 saveNotice?: { message: string };
 onDismissSaveNotice?: () => void;
};
const roleOptions=[
 {value:'all',label:'ทุกบทบาท'},
 {value:'admin',label:'Admin'},
 {value:'viewer',label:'Viewer'},
];
const statusOptions=[
 {value:'all',label:'ทุกสถานะ'},
 {value:'active',label:'ใช้งาน'},
 {value:'inactive',label:'ระงับ'},
];
function lastLogin(value:string|null){
 if(!value)return 'ยังไม่เคยเข้าสู่ระบบ';
 const date=new Date(value);
 return Number.isNaN(date.valueOf())?'ไม่ทราบเวลา':new Intl.DateTimeFormat('th-TH',{
  dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Bangkok',
 }).format(date);
}

export function UserManagement({users,loading,error,staleAt,onRefresh,onAdd,onEdit,onImport,onHistory,userId,saveNotice,onDismissSaveNotice}:Props){
 const [initial]=useState(()=>readPreference<UserFilters & {page:number}>(userId,'users',v=>{
  if(!record(v))return null;
  return {search:textValue(v.search),role:v.role==='admin'||v.role==='viewer'?v.role:'all',status:v.status==='active'||v.status==='inactive'?v.status:'all',page:Number.isSafeInteger(v.page)&&Number(v.page)>0?Number(v.page):1} as const;
 },{search:'',role:'all',status:'all',page:1}));
 const [filters,setFilters]=useState<UserFilters>({search:initial.search,role:initial.role,status:initial.status});
 const [requestedPage,setRequestedPage]=useState(initial.page);
 const [pageChange,setPageChange]=useState(0);
 const [animatePage,setAnimatePage]=useState(false);
 const filteredUsers=filterUsers(users??[],filters);
 const {items:pageUsers,page,totalPages,first,last}=paginateUsers(filteredUsers,requestedPage);
 useEffect(()=>{if(users&&!loading&&!staleAt&&page!==requestedPage)setRequestedPage(page);},[users,loading,staleAt,page,requestedPage]);
 useEffect(()=>{writePreference(userId,'users',{...filters,page:requestedPage});},[userId,filters,requestedPage]);
 const updateFilters=(next:UserFilters)=>{setFilters(next);setRequestedPage(1);setAnimatePage(false);};
 const resetFilters=()=>updateFilters({search:'',role:'all',status:'all'});
 const goToPage=(next:number)=>{
  if(next===page)return;
  setRequestedPage(next);
  setPageChange(previous=>previous+1);
  setAnimatePage(true);
 };
 useEffect(()=>{
  if(!saveNotice||!onDismissSaveNotice)return;
  const timer=window.setTimeout(onDismissSaveNotice,3000);
  return ()=>window.clearTimeout(timer);
 },[saveNotice,onDismissSaveNotice]);
 const counts=[
  {key:'total',label:'ผู้ใช้ทั้งหมด',count:users?.length,icon:UsersRound},
  {key:'admin',label:'Admin',count:users?.filter(u=>u.role==='admin').length,icon:ShieldCheck},
  {key:'viewer',label:'Viewer',count:users?.filter(u=>u.role==='viewer').length,icon:Eye},
  {key:'active',label:'เปิดใช้งาน',count:users?.filter(u=>u.is_active).length,icon:CircleCheck},
 ] as const;
 const showLoading=loading||(!users&&!error);
 const skeletonRows=Array.from({length:pageUsers.length||5},(_,index)=>index);
 const staleStatus=staleAt!=null?`แสดงข้อมูลที่ยืนยันล่าสุดเมื่อ ${lastLogin(new Date(staleAt).toISOString())}`:null;
 const emptyMessage=users?.length===0?'ยังไม่มีผู้ใช้ในระบบ':'ไม่พบบัญชีที่ตรงกับคำค้นหาหรือตัวกรอง';
 const emptyState=users&&!pageUsers.length?<div className="user-admin-state">
  {users.length>0&&<Search size={24} aria-hidden="true"/>}
  <p>{emptyMessage}</p>
  {users.length>0&&<button type="button" className="button secondary" onClick={resetFilters}>ล้างตัวกรอง</button>}
 </div>:null;

 return <main className="content user-admin-page" aria-labelledby="users-title">
  <header className="user-admin-heading">
   <div className="user-admin-heading-copy">
    <h1 id="users-title">จัดการผู้ใช้</h1>
    <p className="muted">จัดการบัญชีพนักงานและสิทธิ์การเข้าถึงระบบ</p>
   </div>
   <div className="user-admin-primary-actions">
    {onImport&&<button type="button" className="button secondary" onClick={onImport}>
     <Upload size={16} aria-hidden="true"/>เพิ่มผู้ใช้หลายคน
    </button>}
    <button type="button" className="button primary" onClick={onAdd}>
     <Plus size={16} aria-hidden="true"/>เพิ่มผู้ใช้
    </button>
   </div>
  </header>

  <section className="user-admin-summary" aria-label="ภาพรวมผู้ใช้">
   <dl className="user-admin-stat-strip" aria-label="สรุปจำนวนบัญชีผู้ใช้งาน">
    {counts.map(({key,label,count,icon:Icon})=><div className={'user-admin-stat user-admin-stat-'+key} key={key}>
     <dt>{label}<Icon aria-hidden="true" strokeWidth={1.7}/></dt>
     <dd><strong>{count?.toLocaleString('th-TH')??'—'}</strong></dd>
    </div>)}
   </dl>
  </section>

  <section className="user-admin-panel user-admin-results-panel" aria-labelledby="user-list-title">
   <div className="user-admin-panel-heading">
    <div className="user-admin-panel-copy">
     <h2 id="user-list-title">รายชื่อผู้ใช้งาน</h2>
     <span aria-live="polite">{users? `แสดง ${filteredUsers.length} จาก ${users.length} บัญชี` : ''}</span>
    </div>
    <div className="user-admin-panel-actions">
     {onHistory&&<button type="button" className="button secondary" onClick={onHistory}>
      <History size={16} aria-hidden="true"/>ประวัติการเพิ่มผู้ใช้
     </button>}
     <button type="button" className="button secondary user-admin-refresh" aria-disabled={showLoading} onClick={()=>{if(!showLoading){setAnimatePage(false);onRefresh();}}} aria-label="รีเฟรชรายชื่อผู้ใช้">
      <RefreshCw size={16} aria-hidden="true" className={showLoading?'user-admin-refreshing':undefined}/>{showLoading?'กำลังรีเฟรช…':'รีเฟรชรายชื่อ'}
     </button>
    </div>
   </div>
   <fieldset className="user-filters" disabled={!users}>
    <legend className="sr-only">ค้นหาและกรองผู้ใช้</legend>
    <div className="user-admin-search-field">
     <label htmlFor="user-search">ค้นหารหัสพนักงานหรือชื่อ</label>
     <div className="user-admin-search-wrap"><Search size={17} aria-hidden="true"/>
      <input id="user-search" type="search" autoComplete="off" placeholder="รหัสพนักงาน หรือชื่อ-นามสกุล"
       value={filters.search} onChange={e=>updateFilters({...filters,search:e.target.value})}/>
     </div>
    </div>
    <AdminSelect label="บทบาท" value={filters.role} options={roleOptions}
     disabled={!users} onChange={value=>updateFilters({...filters,role:value as UserFilters['role']})}/>
    <AdminSelect label="สถานะ" value={filters.status} options={statusOptions}
     disabled={!users} onChange={value=>updateFilters({...filters,status:value as UserFilters['status']})}/>
    <button type="button" className="button secondary user-admin-clear" onClick={resetFilters}
     disabled={!filters.search&&filters.role==='all'&&filters.status==='all'}>
     ล้างตัวกรอง
    </button>
   </fieldset>
   <p className="sr-only" role="status">{showLoading?'กำลังโหลดรายชื่อผู้ใช้…':''}</p>
   {(error||staleStatus)&&<div className="user-admin-list-error" role={error?'alert':'status'}>
    <AlertCircle size={18} aria-hidden="true"/><span>{error??'โหลดรายชื่อผู้ใช้ล่าสุดไม่สำเร็จ'}{staleStatus&&<small>{staleStatus}</small>}</span>
    <button type="button" className="button secondary" disabled={showLoading} onClick={onRefresh}>ลองอีกครั้ง</button>
   </div>}
      <div key={pageChange} className={animatePage?'user-admin-page-change':undefined} aria-busy={showLoading}
       onAnimationEnd={event=>{if(event.target===event.currentTarget)setAnimatePage(false);}}>
      <div className="table-wrap user-admin-table-wrap" tabIndex={0} aria-label="ตารางรายชื่อผู้ใช้ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม">
       <table className="user-admin-table">
        <thead><tr><th scope="col">รหัสพนักงาน</th><th scope="col">ชื่อ-นามสกุล</th><th scope="col">Role</th><th scope="col">สถานะ</th><th scope="col">Login ล่าสุด</th><th scope="col">Action</th></tr></thead>
        <tbody inert={showLoading} className={showLoading?'user-admin-items-loading':undefined}>
         {showLoading&&!pageUsers.length?skeletonRows.map(index=><tr key={index} aria-hidden="true" className="user-admin-skeleton">
         <td colSpan={6}><span/></td>
        </tr>):emptyState?<tr><td colSpan={6}>{emptyState}</td></tr>:pageUsers.map(user=><tr key={user.user_id}>
         <td><span>{user.employee_id}</span></td><td><span>{user.full_name}</span></td>
         <td><span>{user.role==='admin'?'Admin':'Viewer'}</span></td>
         <td><span className={'status-badge '+(user.is_active?'active':'inactive')}>{user.is_active?'ใช้งาน':'ระงับ'}</span></td>
         <td><span>{lastLogin(user.last_login)}</span></td>
         <td><button className="text-button" type="button" onClick={()=>onEdit(user)} aria-label={`จัดการ ${user.full_name}`}>จัดการ</button></td>
        </tr>)}</tbody>
       </table>
      </div>
      <div className={'user-cards'+(showLoading?' user-admin-items-loading':'')} inert={showLoading}>
       {showLoading&&!pageUsers.length?skeletonRows.map(index=><div className="user-card user-admin-skeleton" key={index} aria-hidden="true">
       <span/><span/><span/>
      </div>):emptyState??pageUsers.map(user=><article className="user-card" key={user.user_id}>
       <h3>{user.full_name}</h3>
       <dl>
        <div><dt>รหัสพนักงาน</dt><dd>{user.employee_id}</dd></div>
        <div><dt>Role</dt><dd>{user.role==='admin'?'Admin':'Viewer'}</dd></div>
        <div><dt>สถานะ</dt><dd><span className={'status-badge '+(user.is_active?'active':'inactive')}>{user.is_active?'ใช้งาน':'ระงับ'}</span></dd></div>
        <div><dt>Login ล่าสุด</dt><dd>{lastLogin(user.last_login)}</dd></div>
       </dl>
       <button className="button secondary" type="button" onClick={()=>onEdit(user)} aria-label={`จัดการ ${user.full_name}`}>จัดการ</button>
      </article>)}</div>
      </div>
      {totalPages>1&&<UserListPagination page={page} totalPages={totalPages} first={first} last={last}
       total={filteredUsers.length} onPage={goToPage}/>}
  </section>
  <div className="user-admin-feedback">
   <p role="status">{saveNotice&&<><Check size={17} aria-hidden="true"/>{saveNotice.message}</>}</p>
   {saveNotice&&<button type="button" className="text-button" aria-label="ปิดข้อความแจ้งผล" onClick={onDismissSaveNotice}>
    <X size={17} aria-hidden="true"/>
   </button>}
  </div>
 </main>;
}
