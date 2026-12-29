// Qualified production facade. Current pinned kernel readiness is false; no path to DB.
import {buildTrustedService} from './command-service-internal.mjs';
import {checkKernelReadiness} from './portable-kernel.mjs';
export function createTrustedCommandService({pool,verifyBearer,ownerId,qualifiedProbeSnapshot}){
 let readiness;
 try{readiness=checkKernelReadiness(qualifiedProbeSnapshot);}catch{readiness=null;}
 // Source-only kernel sets productionAuthorized=false deliberately. No caller override.
 const qualified=readiness?.qualified===true&&readiness?.productionAuthorized===true;
 return buildTrustedService({pool,verifyBearer,ownerId,qualification:()=>qualified});
}
