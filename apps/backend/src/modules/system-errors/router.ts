import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { requireAdmin,requireSession,type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';
import type { SystemErrorStore } from './repository.js';

// The router declares its own optional Overview capability explicitly so it
// remains type-safe with legacy SystemErrorStore implementations and tests.
type SystemErrorsRouterStore = Pick<SystemErrorStore, 'list' | 'detail'> & {
 overview?: () => Promise<unknown>;
};
const base='/api/v1/admin/system-errors';
const id=z.string().refine(value=>/^[1-9][0-9]{0,18}$/.test(value) && BigInt(value)<=9223372036854775807n);
const query=z.strictObject({
 view:z.enum(['all','attention','authentication']).optional(),
 severity:z.enum(['warning','error','critical']).optional(),
 source:z.enum(['frontend','backend','database','worker']).optional(),
 error_code:z.string().regex(/^[A-Z0-9_]{1,70}$/).optional(),
 from:z.iso.date().optional(),to:z.iso.date().optional(),
 cursor:id.optional(),page:z.coerce.number().int().min(1).max(100000).optional(),limit:z.coerce.number().int().min(1).max(100).default(25)
}).refine(value=>(!value.from||!value.to||value.from<=value.to) && !(value.page!==undefined && value.cursor!==undefined));
export function systemErrorsRouter(config:AccessConfig,lookup:SessionLookup,store:SystemErrorsRouterStore){
 const router=Router();
 const readOverview=store.overview?.bind(store);
 router.use(base,(_req,res,next)=>{res.locals.requestId=randomUUID();res.set('Cache-Control','no-store').set('X-Request-ID',res.locals.requestId as string);next();},requireSession(config,lookup),requireAdmin);
 router.use(base,rateLimit({windowMs:900_000,limit:150,standardHeaders:'draft-8',legacyHeaders:false,keyGenerator:(_req,res)=>res.locals.user.userId as string}));
 router.get(base,async(req,res)=>{const parsed=query.safeParse(req.query);if(!parsed.success){res.status(400).json({error:{code:'INVALID_REQUEST',message_th:'เงื่อนไขการค้นหาไม่ถูกต้อง'},request_id:res.locals.requestId});return;}
  try {const data=await store.list(parsed.data);res.json({data,meta:{request_id:res.locals.requestId}});}catch{res.status(503).json({error:{code:'SYSTEM_ERROR_REPORT_UNAVAILABLE',message_th:'ไม่สามารถอ่านรายงานได้'},request_id:res.locals.requestId});}
 });
 router.get(base+'/overview',async(req,res)=>{
  if(Object.keys(req.query).length){res.status(400).json({error:{code:'INVALID_REQUEST'},request_id:res.locals.requestId});return;}
  if(!readOverview){res.status(503).json({error:{code:'SYSTEM_HEALTH_UNAVAILABLE'},request_id:res.locals.requestId});return;}
  try{const overview=await readOverview();res.json({data:overview,meta:{request_id:res.locals.requestId}});}
  catch{res.status(503).json({error:{code:'SYSTEM_HEALTH_UNAVAILABLE'},request_id:res.locals.requestId});}
 });
 router.get(base+'/:id',async(req,res)=>{if(Object.keys(req.query).length){res.status(400).json({error:{code:'INVALID_REQUEST'},request_id:res.locals.requestId});return;}
  const parsed=id.safeParse(req.params.id);if(!parsed.success){res.status(400).json({error:{code:'INVALID_REQUEST'},request_id:res.locals.requestId});return;}
  try{const record=await store.detail(parsed.data);if(!record){res.status(404).json({error:{code:'NOT_FOUND'},request_id:res.locals.requestId});return;}res.json({data:record,meta:{request_id:res.locals.requestId}});}
  catch{res.status(503).json({error:{code:'SYSTEM_ERROR_REPORT_UNAVAILABLE'},request_id:res.locals.requestId});}
 });
 return router;
}
