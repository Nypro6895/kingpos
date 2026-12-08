"use client";
import type {ReactNode} from 'react';
import {SingleWorkspaceWindow} from '@/app/pos/single-workspace-window';
import {usePortableWorkspaceState} from './portable-workspace-state';
import {portableSessionIdentity} from '@/lib/portable-session-lifecycle';

/** A retired pair or enrollment must never hold the next ID's window lock. */
export function PortableWorkspaceWindow({children}:{children:ReactNode}){
 const workspace=usePortableWorkspaceState();
 const ownershipScope=workspace?.scope&&workspace.enrollmentGeneration?workspace.scope+':'+workspace.enrollmentGeneration:undefined;
 return <SingleWorkspaceWindow key={portableSessionIdentity(workspace?.scope??'',workspace?.enrollmentGeneration,workspace?.deviceId)} id="portable-pos" ownershipScope={ownershipScope} allowHandoff={false}><div style={{display:'contents'}} data-portable-session-editor data-portable-session-scope={workspace?.scope??''} data-portable-session-generation={workspace?.enrollmentGeneration??''}>{children}</div></SingleWorkspaceWindow>;
}
