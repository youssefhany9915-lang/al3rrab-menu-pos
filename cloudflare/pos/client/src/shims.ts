import {QueryClient} from "@tanstack/react-query";
export const spaceQueryClient=new QueryClient();
export const SafeAreaTopScrim=()=>null;
const anyProxy:any=new Proxy(function(){},{get:()=>anyProxy,apply:()=>anyProxy});
export const actionFields=()=>anyProxy;
export type ApiResponse<T,A extends keyof T>=T[A] extends {response:any}?any:any;
export function createActionClient<T>():any{return new Proxy({},{get:(_,action)=>async(args={})=>{const r=await fetch("/actions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,args})});const j=await r.json();if(!r.ok)throw new Error(j.error||"خطأ");return j;}})}
