import * as T from 'three/webgpu'
import { InteriorMesh } from '../interior/mesh'
import type { Passage } from './portals'

const IRON=0x465052, BRASS=0xe8a947, CEMENT=0x8e8d81, OAK=0x976440
interface Block { left:number; right:number; start:number; end:number }
export interface Room {
  mesh:T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>
  blocks:Block[]
}

// One local mesh, same axes and dimensions as the walkable space. +Z runs
// from the first ladder towards the far wall, regardless of entry direction.
export function buildRoom(passage:Passage,radius:number):Room {
  const {kind,halfWidth:w,length}=passage
  const drain=kind==='culvert', well=kind==='well', bunker=kind==='bunker'
  const height=drain ? 1.3 : 2.55, floor=well ? 0x68665b : 0x837869
  const brick=passage.home?.derelict ? 0x815e4f : 0xb66949
  const b=new InteriorMesh(), blocks:Block[]=[]
  function solid(x:number,z:number,width:number,depth:number,h:number,tint:number) {
    b.box(x,h/2,z,width,h,depth,tint)
    blocks.push({left:x-width/2-radius,right:x+width/2+radius,start:z-depth/2-radius,end:z+depth/2+radius})
  }
  b.box(0,-0.1,length/2,2*w,0.2,length,floor)
  b.box(0,height+0.1,length/2,2*w+0.4,0.2,length+0.4,0x676056)
  for (const z of [-0.1,length+0.1]) b.box(0,height/2,z,2*w, height,0.2,CEMENT)
  for (const side of [-1,1]) {
    b.box(side*(w+0.1),height/2,length/2,0.2,height,length+0.4,CEMENT)
    if (kind==='cellar' || well) {
      // Stagger the mortar joints rather than repeating a flat wall texture.
      for (let row=0;row<10;row++) for (let i=0;i<length/0.55+1;i++) {
        const z=0.275+i*0.55-(row%2)*0.275
        b.box(side*w,0.128+row*0.255,z,0.075,0.24,0.535,well ? (row+i)%3 ? 0x807d6d : 0x746e64 : brick)
      }
      b.box(side*(w-0.045),0.17,length/2,0.14,0.34,length,0x69665e)
    }
  }
  if (kind==='cellar') {
    // Stepped foundation piers carry the oak floor beams above the aisle.
    for (let z=2;z<length-0.8;z+=2.2) {
      b.box(0,2.4,z,2*w,0.3,0.27,passage.home!.wood)
      for (const side of [-1,1]) {
        solid(side*(w-0.32),z,0.64,0.68,0.34,0x878179)
        b.box(side*(w-0.21),1.29,z,0.42,1.96,0.45,CEMENT)
        b.box(side*(w-0.26),2.16,z,0.52,0.18,0.55,0xb7aa94)
      }
    }
    for (let i=0;i<3;i++) {
      const x=w-0.48-i*0.81
      solid(x,length-0.45,0.76,0.76,0.68,OAK)
      for (const y of [0.09,0.59]) b.box(x,y,length-0.45,0.78,0.08,0.78,0x643e27)
    }
  } else if (well) {
    // A service gallery opens onto the sump. A curb keeps feet out of it.
    solid(0,length-0.76,w*2,1.52,0.18,0x324d50)
    b.box(0,0.2,length-1.47,w*2,0.4,0.15,CEMENT)
    b.box(0,0.87,length-0.72,0.34,0.42,0.34,0x7d6853)
    b.box(0,1.81,length-0.72,0.035,1.53,0.035,0xbf995e)
    for (const y of [0.51,1.37,2.15]) b.box(0,y,length-0.14,w*2,0.1,0.24,IRON)
  } else if (bunker) {
    // Blast walls narrow the shelter into a continuous escape tunnel.
    for (const side of [-1,1]) {
      solid(side*(w+0.98)/2,(length+4)/2,w-0.98,length-4,height,CEMENT)
      b.box(side*0.973,1.2,(length+4)/2,0.02,0.14,length-4,BRASS)
      solid(side*(w-0.46),2,0.92,2.14,0.48,IRON)
      b.box(side*(w-0.46),0.52,2,0.9,0.08,2.1,0x787653)
    }
    for (let z=4;z<length;z+=2) b.box(0,2.42,z,2,0.26,0.21,IRON)
  } else {
    b.box(0,0.002,length/2,w*1.35,0.008,length,0x366368)
    for (const side of [-1,1]) {
      b.box(side*w*0.84,0.036,length/2,w*0.32,0.072,length,0x706f5e)
      for (let z=1.5;z<length;z+=1.5) {
        b.box(side*(w-0.03),height/2,z,0.06,height,0.1,IRON)
        b.box(side*(w-0.062),0.38,z,0.01,0.15,0.11,BRASS)
      }
    }
  }
  for (const end of drain || bunker ? [0,length] : [0]) {
    const sign=end===0 ? 1 : -1
    for (const x of [-0.29,0.29]) b.box(x,height/2,end+sign*0.12,0.06,height,0.06,IRON)
    for (let y=0.2;y<height;y+=0.29) b.box(0,y,end+sign*0.14,0.59,0.042,0.05,BRASS)
    b.box(0,height-0.035,end+sign*0.44,0.93,0.07,0.88,0xe9dfbd)
  }
  const shell=b.finish()
  shell.material.dispose()
  const mesh=new T.Mesh(shell.geometry,new T.MeshLambertMaterial({vertexColors:true}))
  mesh.rotation.y=passage.yaw
  return {mesh,blocks}
}
