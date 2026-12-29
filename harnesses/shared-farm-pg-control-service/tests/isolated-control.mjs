import {buildTrustedControl} from '../src/control-service-internal.mjs';
import {MockControlPool} from './mock-control-pg.mjs';
export function createIsolatedControl({pool,verifyBearer,ownerId}){
 if(!(pool instanceof MockControlPool)||pool.synthetic!==true)throw Error('TEST_FACTORY_REQUIRES_MOCK_POOL');return buildTrustedControl({pool,verifyBearer,ownerId,qualification:()=>true});
}
