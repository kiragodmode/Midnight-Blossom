import type {World,Position,Command,CommandReceipt,ReadonlyDeep,ReducerResult} from '../v0.2/types.js';
export type CharacterId='ren'|'calla';
export type Slot=0|1;
export type DecimalBigint=string; // canonical decimal 0..9223372036854775807, checked on server
export const CONTRACT_VERSION:'0.2.1';
export const MODULE_API:'0.2';
export const SHARED_PROTOCOL:1;
export interface SharedCore {positions:Record<CharacterId,Position>;movementTargets:Partial<Record<CharacterId,Position>>}
export type SharedWorld=Omit<World,'modules'>&{modules:{core:{version:2;data:SharedCore};agriculture:World['modules']['agriculture']}};
export interface SessionRef {protocolVersion:1;playSessionId:string;worldGeneration:DecimalBigint}
export interface LeaseRef extends SessionRef {leaseEpoch:DecimalBigint}
export type SharedType='core/move'|'agriculture/plant'|'agriculture/water'|'agriculture/harvest'|'agriculture/buy-seeds'|'agriculture/sell-wheat';
export type SharedCommand=Omit<Command,'actorId'|'type'>&{actorId:CharacterId;type:SharedType};
export type SharedRequest=({op:'session/open';protocolVersion:1;worldId:string;requestId:string})|
 (SessionRef&{op:'character/available'})|
 (SessionRef&{op:'character/claim';slot:Slot;requestId:string})|
 (LeaseRef&{op:'character/heartbeat'|'character/resume';slot:Slot})|
 (LeaseRef&{op:'character/release';slot:Slot;requestId:string})|
 (LeaseRef&{op:'world/command';clientSequence:number;command:SharedCommand})|
 (SessionRef&{op:'world/sync';afterEventSequence:number})|
 (SessionRef&{op:'world/receipt';commandId:string});
export interface ExecutionContext {readonly actorId:CharacterId;readonly appliedTick:number;readonly eventSequence:number}
export type SharedReducer=(owned:unknown,payload:ReadonlyDeep<Record<string,unknown>>,world:ReadonlyDeep<SharedWorld>,execution:Readonly<ExecutionContext>)=>ReducerResult;
export type CommandResult=({kind:'committed'|'duplicate';protocolVersion:1;worldGeneration:DecimalBigint;receipt:CommandReceipt;eventSequence:number;storageRevision:number})|
 ({kind:'conflict'|'retryable'|'fatal';protocolVersion:1;worldGeneration:DecimalBigint;code:string});
export interface AvailableSlot {slot:Slot;characterId:CharacterId;available:boolean;ownedByThisSession:boolean}
export type SlotViews=readonly [AvailableSlot&{slot:0;characterId:'ren'},AvailableSlot&{slot:1;characterId:'calla'}];
export interface ControlView extends SessionRef {serverTimeMs:number;slots:SlotViews}
export interface SessionOpened extends ControlView {kind:'opened'|'available'|'released'}
export interface LeaseState extends ControlView {kind:'claimed'|'renewed'|'resumed';slot:Slot;leaseEpoch:DecimalBigint;expiresAtServerMs:number}
export interface LeaseConflict extends ControlView {kind:'conflict';code:'CHARACTER_BUSY'|'SESSION_ALREADY_CLAIMED'|'STALE_LEASE'|'STALE_WORLD_GENERATION'|'REQUEST_ID_REUSE'}
export type ControlResult=SessionOpened|LeaseState|LeaseConflict;
export interface WorldClock {anchorTick:number;anchorServerTimeMs:number;running:boolean;activeUntilMs:number;simulationVersion:1}
export interface SyncReport extends ControlView {kind:'snapshot';snapshot:ReadonlyDeep<SharedWorld>;eventSequence:number;storageRevision:number;checkpointHash:string;clock:WorldClock}
export interface DurableEvent {worldGeneration:DecimalBigint;eventSequence:number;appliedTick:number;actorId:CharacterId;command:ReadonlyDeep<SharedCommand>;receipt:CommandReceipt}
export interface EventsReport extends ControlView {kind:'events';afterEventSequence:number;eventSequence:number;storageRevision:number;currentTick:number;clock:WorldClock;events:readonly DurableEvent[]}
export type SyncResult=SyncReport|EventsReport;
export interface Checkpoint {worldId:string;worldGeneration:DecimalBigint;checkpointId:string;completedTick:number;lastEventSequence:number;commandRevision:number;storageRevision:number;stateHash:string;snapshot:ReadonlyDeep<SharedWorld>;clock:WorldClock;simulationVersion:1;contentVersion:string;createdAt:string}
// Transitional local durability seam. Shared-world authoritative ticks are not client writes.
export interface LocalCommandCommit {operationId:string;command:ReadonlyDeep<SharedCommand|Command>;receipt:CommandReceipt;snapshot:ReadonlyDeep<SharedWorld|World>;expectedLocalRevision:number}
export type LocalCommitResult=({kind:'committed'|'duplicate';localRevision:number;receipt?:CommandReceipt})|
 ({kind:'conflict';currentRevision:number})|({kind:'retryable';operationId:string})|({kind:'fatal';code:string});
