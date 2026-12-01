import 'server-only';
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {canonicalOperation,type RecoverableOperation,type OperationAuthority} from './portable-operation-generation';
function key(){const value=process.env.PORTABLE_OPERATION_RECOVERY_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;if(!value)throw Error('Recovery is temporarily unavailable. Saved work has been kept.');return value;}
function body(operation:RecoverableOperation,authority:OperationAuthority,expires:number){return JSON.stringify({purpose:'portable-operation-recovery-v2',operation:createHash('sha256').update(canonicalOperation(operation)).digest('hex'),generation:authority.generation,device:authority.deviceId,expires});}
export function authorizeOperationRecovery(operation:RecoverableOperation,authority:OperationAuthority,now=Date.now()){
 const expires=now+10*60*1000;
 const proof=expires+'.'+createHmac('sha256',key()).update(body(operation,authority,expires)).digest('hex');
 return {generation:authority.generation,proof};
}
export function verifyOperationRecovery(operation:RecoverableOperation,authority:OperationAuthority,now=Date.now()){
 const approval=operation.recoveryApproval;if(!approval||approval.generation!==authority.generation)return false;
 const [stamp,signature,extra]=approval.proof.split('.');const expires=Number(stamp);
 if(extra||!Number.isSafeInteger(expires)||expires<now||expires>now+10*60*1000||!/^[a-f0-9]{64}$/.test(signature??''))return false;
 const expected=createHmac('sha256',key()).update(body(operation,authority,expires)).digest();
 return timingSafeEqual(expected,Buffer.from(signature,'hex'));
}
