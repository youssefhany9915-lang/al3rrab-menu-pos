export {z} from "zod";
export type Ctx={db:<T>()=>any,invalidateQueries:()=>void};
export type ActionsModule=Record<string,any>;
export const defineAction=(x:any)=>x;
