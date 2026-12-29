// TEST ONLY. No network pool; explicit synthetic fixture marker and class check.
import {buildTrustedService} from '../src/command-service-internal.mjs';
import {MockPool} from './mock-pg.mjs';
export function createIsolatedTestService({pool,verifyBearer,ownerId}){
 if(!(pool instanceof MockPool)||pool.synthetic!==true)throw Error('TEST_FACTORY_REQUIRES_MOCK_POOL');
 return buildTrustedService({pool,verifyBearer,ownerId,qualification:()=>true});
}
