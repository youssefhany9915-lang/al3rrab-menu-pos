import { drizzle } from "drizzle-orm/d1";
import { Actions } from "./server/src/actions";
import * as schema from "./server/src/schema";
const cors={"access-control-allow-origin":"*","access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type"};
const json=(x:any,s=200)=>new Response(JSON.stringify(x),{status:s,headers:{...cors,"content-type":"application/json"}});
export default {async fetch(req:Request,env:any){
 const url=new URL(req.url);
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(url.pathname==="/health")return json({ok:true});
 if(url.pathname==="/actions"&&req.method==="POST"){
  try{const {action,args={}}=await req.json() as any;const a=(Actions as any)[action];if(!a)return json({error:"unknown action"},404);
   const parsed=a.request.parse(args);const db=drizzle(env.DB,{schema});
   const ctx={db:()=>db,invalidateQueries:()=>{},env};
   return json(await a.handler(ctx,parsed));
  }catch(e:any){return json({error:e?.message||"error"},400)}
 }
 return env.ASSETS.fetch(req);
}}
