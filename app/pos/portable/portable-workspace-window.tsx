"use client";
import type {ReactNode} from 'react';
import {SingleWorkspaceWindow} from '@/app/pos/single-workspace-window';
import {usePortableWorkspaceState} from './portable-workspace-state';

/** A retired pair or enrollment must never hold the next ID's window lock. */
export function PortableWorkspaceWindow({children}:{children:ReactNode}){
 const workspace=usePortableWorkspaceState();
 const ownershipScope=workspace?.scope&&workspace.enrollmentGeneration?workspace.scope+':'+workspace.enrollmentGeneration:undefined;
 return <SingleWorkspaceWindow key={ownershipScope} id="portable-pos" ownershipScope={ownershipScope} allowHandoff={false}>{children}</SingleWorkspaceWindow>;
}
