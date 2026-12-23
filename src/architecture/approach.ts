import { nearestRoad } from '../settlement'
import { Zone, type Land } from '../terrain'
import type { World } from '../world'
import type { Design } from './design'
import type { Wall } from './facade'

// A door and its path share a façade bay. Mark the route before placing fences or
// plants; never invent a shortcut through a neighbouring building or across a canal.
export function approach(front: Wall, style: Design, land: Land, world: World) {
  if (style.shed || front.width < 1.65) return
  const { b, dx, dz, width } = front
  const bays = Math.max(1,Math.floor((width-0.32)/(style.block ? 2.85 : 2.62)))
  const u = style.church || style.shop ? width/2 : width*(Math.floor(bays/2)+0.5)/bays
  const start = front.point(u,0.22)
  const [x,z] = start
  const road = nearestRoad(world.roads,x,z,[-dz,dx])
  const length = road.distance - road.width/2
  if (length < 0.6 || length > 36) return // direct front path, not a new public road
  const vx = (road.at[0]-x)/road.distance, vz = (road.at[1]-z)/road.distance
  for (let d=0.5; d<length; d+=0.5) {
    if (land.zone(x+vx*d,z+vz*d) & (Zone.Water | Zone.Building | Zone.Rail)) return
  }
  const radius = style.church ? 1.6 : style.shop || style.block ? 1.15 : 0.72
  land.reservePath(start,[x+vx*length,z+vz*length],radius+0.45)
  const count = Math.ceil(length/1.2)
  const run = length/count
  b.level = 1
  let previous = land.height(x,z)
  for (let i=1; i<=count; i++) {
    const px=x+vx*i*run, pz=z+vz*i*run, h=land.height(px,pz)
    b.beam([px-vx*run,previous,pz-vz*run],[px,h,pz],radius*2,0.12,i%2 ? 0xb9ae95 : 0xc3b89f)
    if (style.church) for (const side of [-1,1]) {
      const cx=px+side*vz*radius, cz=pz-side*vx*radius
      b.beam([cx-vx*run,previous,cz-vz*run],[cx,h,cz],0.2,0.18,0x867869)
    }
    previous=h
  }
  if (style.church || style.shop) b.pool(x+vx,land.height(x+vx,z+vz),z+vz,radius*2)
}
