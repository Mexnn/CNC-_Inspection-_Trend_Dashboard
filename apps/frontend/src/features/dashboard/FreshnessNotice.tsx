const bangkok=new Intl.DateTimeFormat('th-TH',{
 timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium',
});

export function FreshnessNotice({status,lastConfirmedAt,refreshing=false,stale=false}:{
 status:'checking'|'partial'|'outdated'|'confirmed'|'stale'|'unavailable';
 lastConfirmedAt:string|null;refreshing?:boolean;stale?:boolean;
}){
 const message=stale?'แสดงข้อมูลรอบก่อน · โหลดข้อมูลล่าสุดไม่สำเร็จ':refreshing?'กำลังโหลดข้อมูลล่าสุด…':
  status==='partial'?'ซิงค์ได้บางส่วน · รายการที่ยังยืนยันไม่ได้คงข้อมูลเดิม':
  status==='outdated'?'รอบล่าสุดไม่สำเร็จ · ข้อมูลอาจไม่เป็นปัจจุบัน':
  status==='checking'?'กำลังตรวจสอบเวลาอัปเดต…':status==='stale'?'ยังยืนยันข้อมูลรุ่นล่าสุดไม่ได้':
  status==='unavailable'?'ตรวจสอบสถานะอัปเดตไม่ได้':'';
 return <p className="dashboard-date-notice" role="status">
  {lastConfirmedAt&&<>{status==='partial'||status==='outdated'?'ซิงค์ครบล่าสุด':'ยืนยันการซิงค์ล่าสุด'} <time dateTime={lastConfirmedAt}>{bangkok.format(new Date(lastConfirmedAt))}</time> (เวลาไทย)</>}
  {message&&<>{lastConfirmedAt?' · ':''}{message}</>}
 </p>;
}
