import {Group, type Scene, type Vector3} from 'three/webgpu'
import {BLOCK,type Tile} from './batch'

// Distance to the block edge, in metres. Stay beyond the 145 m trim tier
// plus its tile diagonal; a half-tile return band prevents threshold chatter.
const FALLBACK=220, RETURN=196

export function hierarchy(scene:Scene) {
  const blocks=new Map<number,{x:number; z:number; detail:Group; proxy:Group}>()
  function attach({layer,x,z}:Tile,group:Group) {
    if (layer!=='proxy' && layer!=='detail') {
      scene.add(group)
      return
    }
    const i=Math.floor(x/BLOCK), j=Math.floor(z/BLOCK), key=i*65536+j
    let block=blocks.get(key)
    if (!block) {
      block={x:(i+0.5)*BLOCK,z:(j+0.5)*BLOCK,detail:new Group(),proxy:new Group()}
      block.proxy.visible=false
      scene.add(block.detail,block.proxy)
      blocks.set(key,block)
    }
    block[layer].add(group)
  }
  function update(eye:Vector3,altitude:number) {
    for (const {x,z,detail,proxy} of blocks.values()) {
      const dx=Math.max(0,Math.abs(eye.x-x)-BLOCK/2)
      const dz=Math.max(0,Math.abs(eye.z-z)-BLOCK/2)
      const limit=proxy.visible ? RETURN : FALLBACK
      proxy.visible=dx*dx+dz*dz+altitude*altitude>limit*limit
      detail.visible=!proxy.visible
    }
  }
  return {attach,update}
}
