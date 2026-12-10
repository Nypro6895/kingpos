import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Browser component fixtures keep their actual target components. Next's link
// adapter and server actions are framework/transport boundaries; never bundle
// the Next runtime or a server/provider implementation into the synthetic page.
export function isolatedNextLink(){return{name:'isolated-next-link',setup(b){
 b.onResolve({filter:/^next\/link$/},()=>({path:'next/link',namespace:'isolated-next-link'}));
 b.onLoad({filter:/.*/,namespace:'isolated-next-link'},()=>({contents:'import React from "react";export default function Link({children,href,prefetch,replace,scroll,locale,onNavigate,...props}){return React.createElement("a",{...props,href},children);}',loader:'js',resolveDir:process.cwd()}));
}};}

export function isolatedServerActions(){return{name:'isolated-server-actions',setup(b){
 b.onResolve({filter:/^(?:@\/|\.)/},args=>{
  const base=args.path.startsWith('@/')?path.resolve(args.path.slice(2)):path.resolve(args.resolveDir,args.path);
  const file=['','.ts','.tsx'].map(ext=>base+ext).find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());
  if(!file)return;
  const text=fs.readFileSync(file,'utf8');if(!/^\s*["']use server["'];/.test(text))return;
  return{path:file,namespace:'isolated-server-actions'};
 });
 b.onLoad({filter:/.*/,namespace:'isolated-server-actions'},args=>{
  const text=fs.readFileSync(args.path,'utf8'),source=ts.createSourceFile(args.path,text,ts.ScriptTarget.Latest,true),names=[];
  for(const node of source.statements)if(node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)){
   if(ts.isFunctionDeclaration(node)&&node.name)names.push(node.name.text);
   if(ts.isVariableStatement(node))for(const decl of node.declarationList.declarations)if(ts.isIdentifier(decl.name))names.push(decl.name.text);
  }
  return{contents:names.map(name=>`export const ${name}=async(...args)=>{if(typeof window.qaCall!=="function")throw Error("Unexpected isolated server action: ${name}");return window.qaCall("${name}",args);};`).join('\n')};
 });
}};}
