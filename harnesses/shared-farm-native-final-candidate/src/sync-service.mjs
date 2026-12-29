import {buildSyncService} from './sync-service-internal.mjs';
import {checkKernelReadiness} from './portable-kernel.mjs';
export function createTrustedSyncService({pool,verifyBearer,ownerId,qualifiedProbeSnapshot}){
 let ready;try{ready=checkKernelReadiness(qualifiedProbeSnapshot)}catch{ready=null}
 const qualified=ready?.qualified===true&&ready?.productionAuthorized===true;
 return buildSyncService({pool,verifyBearer,ownerId,qualified:()=>qualified});
}
