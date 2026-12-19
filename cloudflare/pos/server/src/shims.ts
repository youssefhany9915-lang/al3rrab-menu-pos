export {z} from "zod";
export type Ctx={db:<T>()=>any,invalidateQueries:()=>void,env?:Record<string,string|undefined>};
export type ActionsModule=Record<string,any>;
export const defineAction=(x:any)=>x;
