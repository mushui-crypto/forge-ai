/** Read-only view shape kept only by the legacy Phase 04 presentation adapter. */
export type Mode='快速原型'|'专业资产'|'完整工程'
export type TaskStatus='planning'|'ready'|'running'|'paused'|'cancelled'|'failed'|'succeeded'
export type StepStatus='pending'|'running'|'completed'|'failed'
export type TaskStep={name:string;status:StepStatus;input:string;output:string;error?:string;attempts:number}
export type TaskRun={id:string;status:TaskStatus;steps:TaskStep[];logs:string[];version:number;failOnce:boolean;createdAt:string}
export type Task={id:string;projectId:string;intent:string;mode:Mode;context:{name:string;description:string;style:string;specs?:Record<string,string>};specification:{goal:string;platform:string;assumptions:string[]};status:TaskStatus;runs:TaskRun[];createdAt:string;revision:number;parentTaskId?:string;origin?:{kind:'canvas';objectId:string;objectName:string;width?:number;height?:number}}
