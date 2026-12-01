'use client';
import {useMemo,useSyncExternalStore} from 'react';
import {CHECKIN_SERVICES_KEY,CHECKIN_SERVICES_CHANGED,normalizeCheckInServiceOptions,type CheckInServiceOptions} from './customer-checkin-services';
function read(){try{return localStorage.getItem(CHECKIN_SERVICES_KEY) ?? '';}catch{return '';}}
function subscribe(listener:()=>void){const changed=(event:StorageEvent)=>{if(event.key===CHECKIN_SERVICES_KEY||event.key===null)listener();};window.addEventListener(CHECKIN_SERVICES_CHANGED,listener);window.addEventListener('storage',changed);return()=>{window.removeEventListener(CHECKIN_SERVICES_CHANGED,listener);window.removeEventListener('storage',changed);};}
export function useCheckInServiceOptions(){const raw=useSyncExternalStore(subscribe,read,()=> '');return useMemo(()=>{try{return normalizeCheckInServiceOptions(JSON.parse(raw));}catch{return normalizeCheckInServiceOptions(null);}},[raw]);}
export function saveCheckInServiceOptions(value:CheckInServiceOptions){const {addOnIds:_ids,...options}=normalizeCheckInServiceOptions(value);void _ids;localStorage.setItem(CHECKIN_SERVICES_KEY,JSON.stringify(options));window.dispatchEvent(new Event(CHECKIN_SERVICES_CHANGED));}
