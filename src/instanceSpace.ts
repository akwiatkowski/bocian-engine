import * as T from 'three/webgpu'
import { attribute, dot, vec3 } from 'three/tsl'

// Three r180 evaluates positionNode BEFORE the instance transform. Growth is
// local, but displacements in metres (gust, water level, broken trunk) must
// first be projected onto the instance axes. Alias the existing pose array,
// keeping all three axes in one vertex buffer even for detailed foliage.
export function bindAxes(mesh:T.InstancedMesh) {
  const axes = new T.InstancedInterleavedBuffer(mesh.instanceMatrix.array,16)
  for (const [i,name] of ['axisX','axisY','axisZ'].entries()) {
    mesh.geometry.setAttribute(name,new T.InterleavedBufferAttribute(axes,3,i*4))
  }
  return axes
}

export const axisX = attribute('axisX','vec3')
export const axisY = attribute('axisY','vec3')
export const axisZ = attribute('axisZ','vec3')

// Inverse of a rotation with independent scales: project onto each orthogonal
// column, dividing by its squared length (Euclidean vector projection).
export function localShift(shift:T.Node) {
  const projection = vec3(dot(shift,axisX),dot(shift,axisY),dot(shift,axisZ))
  return projection.div(vec3(dot(axisX,axisX),dot(axisY,axisY),dot(axisZ,axisZ)))
}
