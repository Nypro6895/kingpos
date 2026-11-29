export type PortableWebUpdateStatus = "checking" | "current" | "downloading" | "waiting" | "applying" | "offline";
export function createPortableWebUpdater(deps: {
 loadedDeployment: string; latest(): Promise<string | null>; prepare(expectedDeployment: string): Promise<boolean>;
 preparedDeployment(): Promise<string | null>; canApply(): boolean; apply(): void;
 status(value: PortableWebUpdateStatus): void;
}) {
 let running=false,stopped=false,applied=false;
 return { stop(){stopped=true;}, async check(){
  if(running||stopped||applied)return;running=true;
  try{
   deps.status("checking");const latest=await deps.latest();if(stopped)return;
   if(!latest)throw Error("Offline");
   if(latest===deps.loadedDeployment){deps.status("current");return;}
   deps.status("downloading");
   if(!await deps.prepare(latest)||stopped)return;
   const prepared=await deps.preparedDeployment();if(stopped)return;
   // A mixed or incomplete generation can never replace the loaded document.
   if(prepared!==latest){deps.status("waiting");return;}
   if(!deps.canApply()){deps.status("waiting");return;}
   // Promotion during the download must not be mislabeled as up to date.
   if(await deps.latest()!==latest||stopped){deps.status("waiting");return;}
   if(!deps.canApply()){deps.status("waiting");return;}
   applied=true;deps.status("applying");deps.apply();
  }catch{if(!stopped)deps.status("offline");}finally{running=false;}
 }};
}
