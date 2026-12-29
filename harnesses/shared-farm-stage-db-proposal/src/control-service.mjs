import {buildTrustedControl} from './control-service-internal.mjs';
import {checkKernelReadiness} from './portable-kernel.mjs';
// Production facade remains held: pinned kernel qualification and production authorization required.
export function createTrustedControlService({pool,verifyBearer,ownerId,qualifiedProbeSnapshot}){
 let r;try{r=checkKernelReadiness(qualifiedProbeSnapshot);}catch{r=null;}
 const qualified=r?.qualified===true&&r?.productionAuthorized===true;
 return buildTrustedControl({pool,verifyBearer,ownerId,qualification:()=>qualified});
}
