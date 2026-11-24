import { registry, type Section } from './point-registry.js';
import { createDashboardRepository } from './repository.js';
import { createRangeRepository } from './range-repository.js';
import type { ReadDatabase } from './contracts.js';
export function createDashboardService(db:ReadDatabase){
 const repository=createDashboardRepository(db);
 return {...repository, ...createRangeRepository(db), sections:(boomReady=false)=>({sections:[{id:'center',label:'CENTER',available:true},{id:'arm',label:'ARM',available:true},{id:'boom',label:'BOOM',available:boomReady}]}),points:(section:Section)=>({points:registry[section].points.map(({point_id,label,kind})=>({point_id,label,kind}))})};
}
