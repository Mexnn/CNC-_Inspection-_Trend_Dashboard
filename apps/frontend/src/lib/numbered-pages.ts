/** Shared compact page-number sequence for Admin reports. */
export function numberedPages(page: number, totalPages: number): (number | 'ellipsis')[] {
 if (totalPages <= 7) return Array.from({length: Math.max(0,totalPages)}, (_,index)=>index+1);
 const range = new Set<number>([1,totalPages]);
 for (let number=Math.max(1,page-1); number<=Math.min(totalPages,page+1); number++) range.add(number);
 if (page<=3) for (let number=1; number<=4; number++) range.add(number);
 if (page>=totalPages-2) for (let number=totalPages-3; number<=totalPages; number++) range.add(number);
 const ordered=[...range].sort((a,b)=>a-b);
 const result:(number|'ellipsis')[]=[];
 ordered.forEach((number,index)=>{
  if(index>0 && number-ordered[index-1]>1) result.push('ellipsis');
  result.push(number);
 });
 return result;
}
