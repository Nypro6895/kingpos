/** Import only drafts whose retired tokens were authorized for this key/device. */
export type LegacyDraftCandidate={key:string;raw:string;savedAt:number};
export function legacyDraftCandidates(storage:Pick<Storage,'getItem'>,keys:string[]):LegacyDraftCandidate[]{
 const result:LegacyDraftCandidate[]=[];
 for(const key of [...new Set(keys)]){const raw=storage.getItem(key);if(!raw)continue;try{const saved=JSON.parse(raw);if(saved.schema===1&&saved.outbox?.schema===1&&!saved.importedTo&&(saved.outbox.head||saved.outbox.next||saved.recovery))result.push({key,raw,savedAt:Number(saved.savedAt)||0});}catch{/* Never destroy an unrecognized old record. */}}
 return result;
}
export function importLegacyDraft(storage:Pick<Storage,'getItem'|'setItem'>,target:string,candidate:LegacyDraftCandidate){
 if(storage.getItem(target))throw Error('The current draft already has saved work.');
 const source=JSON.parse(candidate.raw);
 storage.setItem(target,JSON.stringify({...source,importedFrom:candidate.key}));
 // Keep the original cart, request IDs and source record; only add an archive marker.
 storage.setItem(candidate.key,JSON.stringify({...source,importedTo:target}));
}
export function finishLegacyDraftImport(storage:Pick<Storage,'getItem'|'setItem'>,target:string){
 const raw=storage.getItem(target);if(!raw)return;const saved=JSON.parse(raw);if(typeof saved.importedFrom!=='string')return;
 const source=storage.getItem(saved.importedFrom);if(!source)return;const original=JSON.parse(source);if(original.importedTo!==target)storage.setItem(saved.importedFrom,JSON.stringify({...original,importedTo:target}));
}
