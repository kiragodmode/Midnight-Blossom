export type Version = string;
export type Character = "Ren" | "Calla";
export interface Position { x:number; z:number }
export interface Manifest { id:string; version:Version; apiVersion:"0.2"; dependencies:Record<string,Version>; stateNamespace?:string; }
export interface Command { id:string; worldId:string; actorId:string; type:string; payload:Record<string,unknown>; expectedCommandRevision?:number; }
export interface CommandReceipt { commandId:string; status:"accepted"|"rejected"; appliedTick:number; commandRevision:number; errorCode?: "INVALID_PAYLOAD"|"UNAUTHORIZED"|"INSUFFICIENT_FUNDS"|"NOT_READY"|"STALE_REVISION"|"CONFLICT"|"INCOMPATIBLE_VERSION"|"COMMAND_ID_REUSE"; }
export interface CoreState {activeCharacter:Character;positions:Record<Character,Position>; movementTargets:Partial<Record<Character,Position>>;}
export interface Plot {cropId:"wheat"|null;watered:boolean;growthTicks:number;}
export interface AgricultureState {inventory:{wheat_seed:number;wheat:number};economy:{coins:number};plots:Record<string,Plot>;harvests:number;}
export interface World {schemaVersion:2;worldId:string;simulationVersion:1;contentVersion:Version;tick:number;commandRevision:number;storageRevision:number;seed:number;modules:{core:{version:1;data:CoreState};agriculture:{version:1;data:AgricultureState}};}
export type ReadonlyDeep<T> = T extends object ? { readonly [K in keyof T]: ReadonlyDeep<T[K]> } : T;
export interface ReducerResult {ok:boolean; data?:unknown;errorCode?:CommandReceipt["errorCode"]}
export interface Registry {registerCommand(type:string,schema:object,handler:(owned:unknown,payload:ReadonlyDeep<Record<string,unknown>>,snapshot:ReadonlyDeep<World>)=>ReducerResult):void;registerSystem(id:string,priority:number,step:(owned:unknown,snapshot:ReadonlyDeep<World>)=>unknown):void;registerStateSchema(namespace:string,schema:object,version:number):void;registerMigration(namespace:string,fromVersion:number,toVersion:number,migrate:(old:unknown)=>unknown):void;registerRenderer(id:string,draw:(prev:ReadonlyDeep<World>,current:ReadonlyDeep<World>,alpha:number)=>void):void;}
export interface Context {getSnapshot():ReadonlyDeep<World>;dispatch(command:Command):Promise<CommandReceipt>;subscribe(event:string,fn:()=>void):()=>void;readonly content:Readonly<Record<string,unknown>>;}
export interface Module {manifest:Manifest;register(registry:Registry):void;init(context:Context):Promise<void>;dispose():Promise<void>;}
