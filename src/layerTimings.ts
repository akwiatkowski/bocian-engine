import { GpuSamples } from './gpuTimings'

// Wall-clock CPU work for each layer, not a GPU timestamp or a frame budget.
// Track only lab captures. A skipped layer costs zero, not the next layer's time.
export class LayerTimings {
  readonly gpu?:GpuSamples
  constructor(measureGpu=true) {
    if (measureGpu) this.gpu=new GpuSamples()
  }
  private sums = {terrain:0, navigation:0, lighting:0, landscape:0, weather:0, fauna:0, water:0, submit:0}
  private previous = 0
  private frames = 0

  begin(now=performance.now()) {
    this.previous=now
    this.frames++
  }

  mark(layer:keyof LayerTimings['sums'],now=performance.now()) {
    this.sums[layer]+=now-this.previous
    this.previous=now
  }

  average() {
    return Object.fromEntries(Object.entries(this.sums).map(([layer,ms])=>[layer,ms/this.frames]))
  }
}
