// Source proposal only. No database connection, credentials, or real auth calls here.
// Supabase SDK getClaims verifies JWT signature; authoritative session checker
// must be separately provisioned/read-only, exact session_id + user_id only.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export class VerifiedAuthError extends Error {
 constructor(code){super(code);this.code=code;}
}
const deny=()=>{throw new VerifiedAuthError('UNAUTHORIZED')};
const unavailable=()=>{throw new VerifiedAuthError('TEMPORARY_UNAVAILABLE')};
export function extractBearer(header){
 if(typeof header!=='string'||header.length>16400||!header.startsWith('Bearer '))deny();
 const token=header.slice(7);if(token.length>16384||!JWT.test(token))deny();return token;
}
export function createSupabaseSessionVerifier({auth,issuer,checkSession,allowedOwner,nowMs=Date.now}){
 if(typeof auth?.getClaims!=='function'||typeof checkSession!=='function'||!UUID.test(allowedOwner)||typeof issuer!=='string'||!issuer.startsWith('https://')||!issuer.endsWith('/auth/v1'))throw Error('AUTH_VERIFIER_NOT_CONFIGURED');
 return async function verifyAccessToken(token){
  if(typeof token!=='string'||token.length>16384||!JWT.test(token))deny();
  let verified;
  try { verified=await auth.getClaims(token); } catch { unavailable(); }
  if(verified?.error) {
   const status=verified.error.status;
   if(status===429||status>=500||verified.error.name==='AuthRetryableFetchError')unavailable();
   deny();
  }
  const claims=verified?.data?.claims;
  // Claims are only interpreted after signature validation by the trusted SDK.
  if(!claims||claims.iss!==issuer||claims.role!=='authenticated'||claims.sub!==allowedOwner||
     !UUID.test(claims.sub)||!UUID.test(claims.session_id)||claims.is_anonymous!==false||
     !(claims.aud==='authenticated'||Array.isArray(claims.aud)&&claims.aud.includes('authenticated')))deny();
  const now=Math.floor(nowMs()/1000);
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(claims.exp)||claims.exp<=now||
     !Number.isSafeInteger(claims.iat)||claims.iat>now+30||
     (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now)))deny();
  let session;
  try { session=await checkSession({userId:claims.sub,authSessionId:claims.session_id}); } catch { unavailable(); }
  // No cache or caller-supplied auth metadata: check exact authoritative current row.
  if(!session||session.userId!==claims.sub||session.authSessionId!==claims.session_id||session.active!==true)deny();
  // Re-check expiry after the potentially slow session lookup.
  if(Math.floor(nowMs()/1000)>=claims.exp)deny();
  return Object.freeze({verified:true,userId:claims.sub,authSessionId:claims.session_id,expiresAtMs:claims.exp*1000});
 }
}
