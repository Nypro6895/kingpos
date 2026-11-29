"use client";
import { useState } from "react";
import { serviceImageUrl } from "@/lib/service-presentation";
export function ServicePhoto({enabled,path,className}:{enabled?:boolean;path?:string|null;className?:string}) {
 const url=serviceImageUrl(enabled,path);const[failed,setFailed]=useState<string|null>(null);
 if(!url || failed===url)return null;
 // eslint-disable-next-line @next/next/no-img-element
 return <img src={url} alt="" className={className} width={56} height={56} loading="lazy" decoding="async" onError={()=>setFailed(url)} style={{width:56,height:56,objectFit:"cover",objectPosition:"center",borderRadius:6,flexShrink:0}}/>;
}
