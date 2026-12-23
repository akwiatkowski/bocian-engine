// Local metres. +Z (sin yaw, cos yaw) follows the stream or the approach trail.
export type Subsurface =
  | {kind:'well'|'bunker'; x:number; z:number; yaw:number}
  | {kind:'culvert'; x:number; z:number; yaw:number; run:number; width:number}
