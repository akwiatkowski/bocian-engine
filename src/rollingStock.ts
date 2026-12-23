import * as T from 'three/webgpu'
import { CONTACT_HEIGHT, RAIL_OFFSET } from './land/rail'
import type { Vec } from './batch'

// Envelope and formation: https://kolej.mkm.szczecin.pl/encyklopedia/en57
// and https://kolej.mkm.szczecin.pl/encyklopedia/en76. Metres from rail top;
// individual bays, end overhangs and fittings are modelled from photographs.
export const stock = {
  EN57: { length:63.97, cars:3 },
  EN76: { length:75.15, cars:4 },
}
export type Series = keyof typeof stock
const HALF = 2.88/2 // half-width of both units (m)
const BLUE = 0x184d93, GOLD = 0xffc329, RED = 0xdd2025, WHITE = 0xf6f5ee
const GLASS = 0x254557, RUBBER = 0x1c242c, FRAME = 0x979fa2, STEEL = 0x505962

// Bake each rigid part into a single draw. Local +Z points towards the cab,
// +Y is up. Only whole bodies and bogies move, never individual windows.
const cube = new T.BoxGeometry()
const wheel = new T.CylinderGeometry(1,1,1,16).rotateZ(Math.PI/2)
const paint = new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide})

class Body {
  private positions: number[] = []
  private colors: number[] = []
  private color = new T.Color()
  private vertex = new T.Vector3()
  private matrix = new T.Matrix4()

  private tint(rgb:number, count:number) {
    const {r,g,b} = this.color.setHex(rgb)
    for (let i=0; i<count; i++) this.colors.push(r,g,b)
  }

  block(x:number,y:number,z:number,w:number,h:number,d:number,rgb:number,pitch=0,shape:T.BufferGeometry=cube) {
    const indices = shape.index!, points = shape.attributes.position
    this.matrix.makeRotationX(pitch).setPosition(x,y,z)
    for (let i=0; i<indices.count; i++) {
      const p = this.vertex.fromBufferAttribute(points,indices.getX(i))
      p.set(p.x*w,p.y*h,p.z*d).applyMatrix4(this.matrix)
      this.positions.push(p.x,p.y,p.z)
    }
    this.tint(rgb,indices.count)
  }

  panel(a:Vec,b:Vec,c:Vec,d:Vec,rgb:number) {
    this.positions.push(...a,...b,...c,...a,...c,...d)
    this.tint(rgb,6)
  }

  mesh(material:T.Material=paint) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    geometry.setAttribute('color',new T.Float32BufferAttribute(this.colors,3))
    geometry.computeVertexNormals()
    const mesh = new T.Mesh(geometry,material)
    mesh.receiveShadow = true
    return mesh
  }
}

export function bogie() {
  const b = new Body()
  const radius = 0.47 // EN57 trailing wheel diameter 940 mm
  b.block(0,0.65,0,1.8,0.38,3.2,RUBBER)
  for (const side of [-1,1]) {
    b.block(side,0.55,0,0.24,0.29,3.12,STEEL)
    for (const z of [-1.12,1.12]) {
      b.block(side*RAIL_OFFSET,radius,z,0.17,radius,radius,RUBBER,0,wheel)
      b.block(side*1.14,radius,z,0.12,0.19,0.19,FRAME,0,wheel)
    }
  }
  return b.mesh()
}

const powder = new T.MeshLambertMaterial({color:0xe9f1fb})
// Light scattering in fog fades along the beam, without adding shadow passes.
const beam = new T.ConeGeometry(1.25,10,12,4,true)
const beamPositions = beam.getAttribute('position')
const beamColors = new T.BufferAttribute(new Float32Array(beamPositions.count*4),4)
for (let i=0;i<beamPositions.count;i++) {
  const falloff = (beamPositions.getY(i)+5)/10
  beamColors.setXYZW(i,1,1,1,falloff**2)
}
beam.setAttribute('color',beamColors)
beam.translate(0,-5,0).rotateX(-Math.PI/2)

export function carriage(series:Series, cab:boolean, collector:boolean, body:T.Material, lights:T.Material, haze:T.Material) {
  const elf = series === 'EN76'
  const half = stock[series].length/stock[series].cars/2
  const end = half-0.21 // half the flexible inter-car connection (m)
  const front = cab && elf ? end-2.45 : end
  const length = end+front, center = (front-end)/2
  const b = new Body()
  b.block(0,0.85,center,2.52,0.39,length,STEEL)
  b.block(0,1.96,center,2*HALF,2.04,length,elf ? WHITE : GOLD)
  b.block(0,1.42,center,2*HALF+0.01,0.97,length,elf ? WHITE : BLUE)
  b.block(0,1.04,center,2*HALF+0.02,0.16,length,elf ? RED : BLUE)
  // Rolled roof shoulders, distinct red cantrail on the Wielkopolskie Elf.
  const roof = elf ? RED : FRAME
  b.block(0,3.14,center,2*HALF,0.34,length,elf ? RED : GOLD)
  b.block(0,3.48,center,2.24,0.36,length,roof)
  for (const side of [-1,1]) {
    const edge = HALF*side, ridge = 1.12*side
    b.panel([edge,3.3,-end],[edge,3.3,front],[ridge,3.66,front],[ridge,3.66,-end],roof)
    for (const z of [-end,front]) b.panel([edge,3.3,z],[ridge,3.66,z],[ridge,3.3,z],[edge,3.3,z],roof)
    // High split panes and fluted steel on the EN57, flush black glazing on the Elf.
    if (!elf) for (const y of [1.23,1.41,1.59]) b.block(edge,y,center,0.07,0.041,length,BLUE)
    const bays = elf ? 9 : 11
    const pitch = (length-0.64)/bays
    for (let j=0; j<bays; j++) {
      const z = -end+0.32+(j+0.5)*pitch
      const door = j===2 || j===bays-3
      if (door) {
        b.block(edge,1.88,z,0.086,2.23,1.47,elf ? RED : GOLD)
        b.block(edge*1.035,1.88,z,0.018,2.23,0.036,RUBBER)
        for (const dz of [-0.34,0.34]) b.block(edge*1.035,2.29,z+dz,0.02,0.94,0.47,GLASS)
        b.block(edge,0.73,z,0.17,0.09,1.55,FRAME)
      } else {
        const y = elf && j>0 && j<bays-1 ? 2.03 : 2.49
        b.block(edge,y,z,0.05,1.02,pitch-0.18,elf ? RUBBER : FRAME)
        b.block(edge*1.02,y,z,0.014,0.91,pitch-0.29,GLASS)
        if (!elf) b.block(edge*1.027,y+0.15,z,0.013,0.045,pitch-0.29,FRAME)
      }
    }
  }
  for (const z of [-end,front]) {
    if (z===front && cab) continue
    b.block(0,2.07,z+Math.sign(z)*0.1,2.16,2.53,0.37,RUBBER)
  }
  for (const z of [-length/4,0,length/4]) {
    b.block(0,3.74,center+z,elf ? 1.79 : 0.84,elf ? 0.26 : 0.14,elf ? 2.6 : 1.04,STEEL)
    b.block(0,0.51,center+z,1.92,0.55,2.27,RUBBER)
  }
  if (collector) pantograph(b,elf)
  if (cab) {
    if (elf) elfCab(b,front,end)
    else classicCab(b,end)
    b.block(0,0.89,end,0.49,0.34,0.42,RUBBER)
  }
  const mesh = b.mesh(body)
  const snow = new T.Mesh(cube,powder)
  snow.position.set(0,3.66,center)
  snow.scale.set(2.26,0,length)
  snow.visible = false
  snow.receiveShadow = true
  mesh.add(snow)
  if (cab) {
    const lens = new T.CylinderGeometry(0.113,0.113,0.064,12).rotateX(Math.PI/2)
    for (const side of [-1,1]) {
      const lamp = new T.Mesh(lens,lights)
      lamp.position.set(side*0.94,1.45,end+0.064)
      const light = new T.Mesh(beam,haze)
      light.position.copy(lamp.position)
      mesh.add(lamp,light)
    }
  }
  return {mesh,snow}
}

function classicCab(b:Body,z:number) {
  // Pre-modernisation EN57: three front panes, round lamps, central upper light.
  b.block(0,1.98,z,2.81,2.05,0.025,GOLD)
  b.block(0,1.24,z+0.018,2.83,0.56,0.024,BLUE)
  for (const x of [-0.88,0,0.88]) {
    b.block(x,2.48,z+0.032,0.8,0.94,0.044,RUBBER)
    b.block(x,2.48,z+0.06,0.71,0.83,0.018,GLASS)
  }
  b.block(0,1.79,z+0.025,0.83,0.2,0.034,RUBBER)
  b.block(0,3.36,z,0.41,0.39,0.23,STEEL)
  b.block(0,3.36,z+0.13,0.23,0.22,0.046,0xffedb5)
  for (const x of [-0.94,0.94]) b.block(x,1.45,z+0.04,0.36,0.37,0.076,STEEL)
}

// Red wrap-around cheeks and sloped black mask, based on the operator's gallery:
// https://koleje-wielkopolskie.com.pl/turystyka/galeria
function elfCab(b:Body,base:number,nose:number) {
  b.block(0,0.91,nose-1.22,2.55,0.83,2.45,WHITE)
  b.block(0,1.45,nose-1.22,2.56,0.32,2.47,RUBBER)
  const profile = [[1.59,nose,1.28],[2.12,nose-0.18,1.26],[3.18,nose-0.94,1.16],
    [3.51,nose-1.43,1.11],[3.66,base,1.12]]
  for (let i=1; i<profile.length; i++) {
    const [y,z,w] = profile[i-1], [top,end,width] = profile[i]
    const glass = i===2 ? GLASS : i===4 ? RED : RUBBER
    b.panel([-0.67,y,z],[0.67,y,z],[0.67,top,end],[-0.67,top,end],glass)
    for (const s of [-1,1]) {
      b.panel([s*0.67,y,z],[s*w,y,z],[s*width,top,end],[s*0.67,top,end],RED)
      b.panel([s*w,y,z],[s*HALF,y,base],[s*HALF,top,base],[s*width,top,end],i===2 ? GLASS : RED)
    }
  }
  b.block(0,1.01,nose,1.32,0.62,0.05,RUBBER)
}

function pantograph(b:Body,elf:boolean) {
  // The head touches the same wire height the track builder uses. A single arm
  // on the Elf, a diamond frame on the older motor car.
  const base = 3.95, knee = (base+CONTACT_HEIGHT)/2
  b.block(0,base-0.1,0,1.48,0.23,2.42,STEEL)
  for (const side of [-1,1]) {
    const reach = 0.94*side
    if (!elf || side===1) {
      const rise = knee-base
      for (const sign of [-1,1]) {
        b.block(0,knee+sign*rise/2,reach/2,0.1,0.088,Math.hypot(reach,rise),0xb43728,Math.atan2(sign*rise,reach))
      }
    }
    b.block(0,CONTACT_HEIGHT-0.032,side*0.17,1.76,0.064,0.076,RUBBER)
  }
}
