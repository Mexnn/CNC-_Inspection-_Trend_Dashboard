type Candidate = {updatedLocal:string;reportId:number};

/** Timestamp arithmetic deliberately uses a calendar surrogate. This prepares
 * a query boundary without asserting Factory timezone or commit semantics. */
export function candidateWatermarkWindow(saved:Candidate,overlapMs:number){
  const parts=/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\.(\d{3})(\d{3})$/.exec(saved.updatedLocal);
  if(!parts||!Number.isSafeInteger(overlapMs)||overlapMs<0||
    !Number.isSafeInteger(saved.reportId)||saved.reportId<=0||saved.reportId>2_147_483_647)
    throw Error('FACTORY_CANDIDATE_WATERMARK');
  const timestamp=`${parts[1]}T${parts[2]}.${parts[3]}Z`;
  const date=new Date(timestamp);
  if(!Number.isFinite(date.getTime())||date.toISOString()!==timestamp||parts[1].startsWith('0000'))
    throw Error('FACTORY_CANDIDATE_TIMESTAMP');
  const rewind=new Date(date.getTime()-overlapMs);
  if(!Number.isFinite(rewind.getTime())||rewind.getUTCFullYear()<1)throw Error('FACTORY_CANDIDATE_OVERLAP');
  const updatedLocal=rewind.toISOString().slice(0,-1).replace('T',' ')+parts[4];
  return {status:'CANDIDATE' as const,lowerBound:{updatedLocal,reportId:0},original:{...saved},
    key:['sys_update_time','rep_top_id'] as const};
}
