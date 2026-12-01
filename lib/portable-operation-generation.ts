/** Connection authority is separate from the durable operation's identity/data. */
export type OperationAuthority={generation:string;deviceId:string};
export type RecoverableOperation={id:string;scope:string;kind:string;occurredAt:string;payload:Record<string,unknown>;enrollmentGeneration?:string;originDeviceId?:string;recoveryApproval?:{generation:string;proof:string}};
const authorities=new Map<string,OperationAuthority>();
export function registerOperationAuthority(scope:string,generation?:string,deviceId?:string){const value=generation&&deviceId?{generation,deviceId}:undefined;if(value)authorities.set(scope,value);return()=>{if(authorities.get(scope)===value)authorities.delete(scope);};}
export function operationAuthority(scope:string){return authorities.get(scope);}
export function operationNeedsRecovery(operation:RecoverableOperation,authority=operationAuthority(operation.scope)){
 if(operation.scope.startsWith('owner:'))return false;
 if(!authority)return true;
 if(operation.enrollmentGeneration===authority.generation&&operation.originDeviceId===authority.deviceId)return false;
 return !(operation.recoveryApproval?.generation===authority.generation&&!!operation.recoveryApproval.proof);
}
export const OPERATION_RECOVERY_MESSAGE='This work belongs to an earlier device registration. Review it before sending.';
export function canonicalOperation(operation:RecoverableOperation){
 const sort=(value:unknown):unknown=>Array.isArray(value)?value.map(sort):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,sort(v)])):value;
 return JSON.stringify(sort({id:operation.id,scope:operation.scope,kind:operation.kind,occurredAt:operation.occurredAt,payload:operation.payload,enrollmentGeneration:operation.enrollmentGeneration,originDeviceId:operation.originDeviceId}));
}
