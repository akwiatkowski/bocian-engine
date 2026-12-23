import * as T from 'three/webgpu'
import { instancedBufferAttribute, instancedDynamicBufferAttribute, mat4 } from 'three/tsl'

// Three r180 InstanceNode.setup assumes a 64 KiB uniform block for up to
// 1000 matrices. WebGL2 only guarantees 16 KiB (MAX_UNIFORM_BLOCK_SIZE).
// Use Three's own interleaved-attribute path for the affected batches only.
export function fitInstanceBlocks(renderer:T.WebGPURenderer) {
  if ('isWebGPUBackend' in renderer.backend) return
  const gl=renderer.domElement.getContext('webgl2')!
  const capacity=Math.floor(gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE)/(16*Float32Array.BYTES_PER_ELEMENT))
  const cutoff=1000 // Three r180, src/nodes/accessors/InstanceNode.js
  if (capacity>=cutoff) return
  const proto=T.InstancedMeshNode.prototype
  const setup=proto.setup
  proto.setup=function(builder) {
    const matrix=this.instanceMatrix
    if (builder.renderer===renderer && !this.instanceMatrixNode && matrix.count>capacity && matrix.count<=cutoff) {
      const buffer=new T.InstancedInterleavedBuffer(matrix.array,16)
      // InstanceNode.update propagates changes to this buffer on subsequent frames.
      Object.assign(this,{buffer})
      const column=matrix.usage===T.DynamicDrawUsage ? instancedDynamicBufferAttribute : instancedBufferAttribute
      // @types/three r180 omits the four-column TSL overload used in InstanceNode.
      const columns=mat4 as (a:T.Node,b:T.Node,c:T.Node,d:T.Node)=>T.Node
      this.instanceMatrixNode=columns(column(buffer,'vec4',16,0),column(buffer,'vec4',16,4),
        column(buffer,'vec4',16,8),column(buffer,'vec4',16,12))
    }
    return setup.call(this,builder)
  }
  import.meta.hot?.dispose(()=>{proto.setup=setup})
}
