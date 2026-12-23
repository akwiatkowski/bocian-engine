import type { Scene } from 'three/webgpu'
import { uniform } from 'three/tsl'

// Wind, water and mist use the observer's timeline. Three's own wall clock
// keeps advancing during lab captures and between paired frames.
const seconds=()=>uniform(0)
const clocks=new WeakMap<Scene,ReturnType<typeof seconds>>()
export function motionTime(scene:Scene) {
  let clock=clocks.get(scene)
  if (!clock) {
    clock=seconds()
    clocks.set(scene,clock)
  }
  return clock
}
