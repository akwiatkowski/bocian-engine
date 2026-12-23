import * as T from 'three/webgpu'
import type { District } from './generate'
import { provenanceLabel } from './provenance'
import { drawProvenance } from './provenanceView'
import { viewshed } from './viewshed'
import { Zone } from './land/grid'
import type { Navigation } from './navigation'
import { historyView, measurement, scalarLabels } from './historyView'
import { cell, type Environment, type TreeSite, type Weather, type WorldState } from './simulation/contracts'
import type { Simulation } from './simulation/engine'
import type { Scalar } from './simulation/history'
import { forestStage, GRASS_COVER, siteGrowth, successionStage, treeAge } from './simulation/succession'

const layers = {
  ...scalarLabels,
  stages:'Growth stages', crops:'Crops', trees:'Tree species', provenance:'Data sources',
}
type Layer = keyof typeof layers
const scales:Record<Scalar,string[]> = {
  sunHours:['#272f50','#73768f','#d6b77c','#fff2a1'],
  temperature:['#43499c','#64bcdf','#fbefb2','#eb9053','#ad3644'],
  soil:['#a35b36','#ead89a','#73c6ad','#2453a2'],
  groundwater:['#ae7646','#fae6ac','#35b2bd','#153d88'],
  drought:['#1b635c','#97c773','#fcd369','#ba322d'],
  snow:['#273f53','#6f99c8','#a7e6ff','#ffffff'],
  ice:['#16355e','#2ec2de','#e9ffff'],
  wind:['#392b70','#307db3','#46c494','#ffe764'],
  flood:['#55503a','#9db99b','#2dbeea','#223897'],
  rain:['#213d46','#719cc2','#6ee6ff','#fac0ff'],
  wetness:['#945939','#dec983','#68b8a2','#23678c'],
  flow:['#1b3932','#51acbf','#8ee0ff','#e1fff9'],
  ponding:['#514939','#819f91','#43d4d7','#3857aa'],
  waterLevel:['#ae7646','#fae6ac','#35b2bd','#153d88'],
  succession:['#d9b677','#b9ce7a','#57a778','#114b47'],
}
const colors:Record<string,string> = {
  rewilded:'#59865b',
  'Standing deadwood':'#a48570', 'Decaying deadwood':'#75665c',
  birch:'#c7ef74', oak:'#de8546', fruit:'#ffb2da', alder:'#5fcfc1', pine:'#79a1ff', spruce:'#b38de5',
  wheat:'#efc066', maize:'#8dc653', rapeseed:'#f9fa61', potato:'#c58994', meadow:'#55c5b5',
  dormant:'#a29387', evergreen:'#34958b', 'new shoots':'#c6f971', flowering:'#ffb1e3', fruiting:'#ed724b',
  'leaf fall':'#bb6034', 'in leaf':'#46b760', growing:'#a3cc66', drying:'#d68b48', seeding:'#dcd68d',
  seedbed:'#855841', sown:'#bb9590', overwintering:'#81b2cc', ripe:'#ffb732', ripening:'#ede34e',
  filling:'#72c5ce', stubble:'#f3d9ac', harvested:'#925d56', cut:'#a6a7e6', regrowth:'#64e799',
}

export function percent(fraction:number) {
  return `${Math.round(fraction*100)}%`
}

export function windDirection({windX,windZ}:Pick<Weather,'windX'|'windZ'>) {
  const heading = Math.round(Math.atan2(windX,-windZ)*4/Math.PI)
  return `to ${['N','NE','E','SE','S','SW','W','NW'][(heading+8)%8]}`
}

export function readings(selector:string) {
  const list = document.querySelector(selector)!
  const rows = new Map<string,HTMLElement>()
  return (values:Record<string,string>) => {
    for (const label in values) {
      let row = rows.get(label)
      if (!row) {
        const term = document.createElement('dt')
        term.textContent = label
        row = document.createElement('dd')
        rows.set(label,row)
        list.append(term,row)
      }
      if (row.textContent!==values[label]) row.textContent = values[label]
    }
  }
}

function groundCell({ground}:District,x:number,z:number) {
  const {cols,rows,spacing} = ground
  const col = T.MathUtils.clamp(Math.round(x/spacing+(cols-1)/2),0,cols-1)
  const row = T.MathUtils.clamp(Math.round(z/spacing+(rows-1)/2),0,rows-1)
  return row*cols+col
}

function zoneName(flags:number) {
  if (flags & Zone.Road) return 'Road'
  if (flags & Zone.Water) return 'Water'
  if (flags & Zone.Building) return 'Building'
  if (flags & Zone.Rail) return 'Railway'
  if (flags & Zone.Marsh) return 'Marsh'
  if (flags & Zone.Shore) return 'Shore'
  if (flags & Zone.Forest) return 'Forest'
  if (flags & Zone.Farm) return 'Farmland'
  return 'Open ground'
}

// Query the same surface as the walker. Test vertical crown ellipsoids and
// trunks only on click; the camera may be orthographic or perspective.
function pickScene(nav:Navigation,district:District,camera:T.Camera,pointer:T.Vector2) {
  const caster = new T.Raycaster()
  caster.setFromCamera(pointer,camera)
  const ray = caster.ray
  const point = new T.Vector3()
  let nearest = Infinity
  let hit: {x:number; z:number; tree:number} | undefined
  const step = Math.min(1,district.ground.spacing)
  for (let distance=0;distance<2200;distance+=step) {
    ray.at(distance,point)
    if (Math.max(Math.abs(point.x),Math.abs(point.z))>district.size/2) continue
    if (point.y>nav.height(point.x,point.z)) continue
    nearest = distance
    hit = {x:point.x,z:point.z,tree:-1}
    break
  }
  const sphere = new T.Sphere(new T.Vector3(),1)
  const scaled = new T.Ray()
  function intersect(tree:TreeSite, base:number, height:number, radius:number) {
    scaled.origin.set((ray.origin.x-tree.x)/radius,(ray.origin.y-base)/height,(ray.origin.z-tree.z)/radius)
    scaled.direction.set(ray.direction.x/radius,ray.direction.y/height,ray.direction.z/radius)
    const stretch = scaled.direction.length()
    scaled.direction.divideScalar(stretch)
    if (!scaled.intersectSphere(sphere,point)) return Infinity
    return scaled.origin.distanceTo(point)/stretch
  }
  for (let i=0;i<district.trees.length;i++) {
    const tree = district.trees[i]
    const {x,z,height,radius} = tree
    if (!height || !radius) continue
    const dx = x-ray.origin.x, dz = z-ray.origin.z
    if (Math.abs(dx*ray.direction.z-dz*ray.direction.x)>radius) continue
    const base = nav.height(x,z)
    const crown = intersect(tree,base+height*0.68,height*0.32,radius)
    const trunk = intersect(tree,base+height*0.36,height*0.36,0.2)
    const distance = Math.min(crown,trunk)
    if (distance<nearest) {
      nearest = distance
      hit = {x,z,tree:i}
    }
  }
  return hit
}

function drawWind(context:CanvasRenderingContext2D,grid:Environment,west:number,north:number,metres:number) {
  context.lineWidth = 3
  context.strokeStyle = '#122a28'
  context.fillStyle = '#fffbed'
  for (let x=52;x<context.canvas.width;x+=105) for (let y=52;y<context.canvas.height;y+=105) {
    context.save()
    context.translate(x,y)
    const i = cell(grid,west+x*metres,north+y*metres)
    context.rotate(Math.atan2(grid.windZ[i],grid.windX[i]))
    context.beginPath()
    context.moveTo(12,0)
    context.lineTo(-8,-7)
    context.lineTo(-4,0)
    context.lineTo(-8,7)
    context.closePath()
    context.stroke()
    context.fill()
    context.restore()
  }
}

export function inspector(nav:Navigation,district:District,panel:HTMLElement,engine:Simulation) {
  const scene = document.querySelector<HTMLCanvasElement>('body > canvas')!
  const map = document.querySelector<HTMLCanvasElement>('#map')!
  const layer = document.querySelector<HTMLSelectElement>('#layer')!
  const zoom = document.querySelector<HTMLSelectElement>('#map-zoom')!
  const legend = document.querySelector('#legend')!
  const marker = document.querySelector<HTMLElement>('#point')!
  const scale = document.querySelector('#scale')!
  const site = document.querySelector('#site')!
  const plant = document.querySelector('#plant')!
  const localValues = readings('#local-values')
  const history = historyView(engine,site)
  const sight = viewshed(district,nav,engine)
  const detail = document.createElement('p')
  detail.id = 'fine-climate'
  detail.hidden = true
  plant.after(detail)
  let lastDetail = -Infinity
  for (const [key,label] of Object.entries(layers)) layer.add(new Option(label,key))
  const context = map.getContext('2d',{willReadFrequently:true})!
  const palettes = new Map<Scalar,Uint8ClampedArray>()
  const width = map.width
  const {size,trees,fields,zones,fieldIds} = district
  let span = size, west = -size/2, north = -size/2
  let image:ImageData
  let camera:T.Camera
  let revision = -1, lastDraw = 0, lastMinute = -1
  let x = nav.target.x, z = nav.target.z, tree = -1
  let changed = true, moved = true

  function center() {
    span = size/Number(zoom.value)
    west = T.MathUtils.clamp(x-span/2,-size/2,size/2-span)
    north = T.MathUtils.clamp(z-span/2,-size/2,size/2-span)
    scale.textContent = `${Math.round(span/4)} m`
    changed = true
  }
  center()
  zoom.onchange = center
  layer.onchange = () => { changed = true }

  function select(east:number,south:number,index = -1) {
    x = T.MathUtils.clamp(east,-size/2,size/2)
    z = T.MathUtils.clamp(south,-size/2,size/2)
    tree = index
    if (x<west || z<north || x>west+span || z>north+span) center()
    moved = true
  }
  document.addEventListener('bocian:revisit',event=>{
    const point=(event as CustomEvent<{x:number;z:number;tree:number}>).detail
    select(point.x,point.z,point.tree)
  })
  function pickTree(east:number,south:number,radius:number) {
    let index = -1
    let nearest = radius*radius
    for (let i=0;i<trees.length;i++) {
      const distance = (trees[i].x-east)**2 + (trees[i].z-south)**2
      if (distance<nearest) { index = i; nearest = distance }
    }
    if (index!==-1) select(trees[index].x,trees[index].z,index)
    else select(east,south)
  }
  map.onclick = event => {
    const bounds = map.getBoundingClientRect()
    const east = west + (event.clientX-bounds.left)/bounds.width*span
    const south = north + (event.clientY-bounds.top)/bounds.height*span
    const radius = layer.value==='trees' || layer.value==='stages' ? 5*span/bounds.width : 3
    if (layer.value==='crops') select(east,south)
    else pickTree(east,south,radius)
  }
  map.onkeydown = event => {
    const step = span/100
    switch (event.key) {
      case 'ArrowLeft': select(x-step,z); break
      case 'ArrowRight': select(x+step,z); break
      case 'ArrowUp': select(x,z-step); break
      case 'ArrowDown': select(x,z+step); break
      case 'Enter': pickTree(x,z,2*step); break
      default: return
    }
    event.stopPropagation()
    event.preventDefault()
  }
  let start:PointerEvent | null = null
  scene.addEventListener('pointerdown', event => {
    if (!panel.hidden && event.button===0 && !document.pointerLockElement) start = event
  })
  scene.addEventListener('pointermove', event => {
    if (start && Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)>4) start = null
  })
  scene.addEventListener('pointerup', event => {
    if (!start || panel.hidden || document.pointerLockElement || !camera) return
    start = null
    const pointer = new T.Vector2(event.clientX/scene.clientWidth*2-1,1-event.clientY/scene.clientHeight*2)
    const hit = pickScene(nav,district,camera,pointer)
    if (hit) select(hit.x,hit.z,hit.tree)
  })

  function draw(state:WorldState) {
    const key = layer.value as Layer
    const {environment} = state
    const categories = new Set<string>()
    const fieldColors:number[] = []
    const fieldLabels:string[] = []
    const rewilded = parseInt(colors.rewilded.slice(1),16)
    let gradient:Uint8ClampedArray | undefined
    let min = Infinity, max = -Infinity
    legend.replaceChildren()
    if (key==='provenance') {
      image ??= context.createImageData(width,width)
      drawProvenance(context,image,legend,district,west,north,span)
      return
    }
    if (key==='crops' || key==='stages') {
      for (const field of fields) {
        const label = key==='crops' ? field.crop : state.plants.growth(field.crop,state,field.offsetDays).stage
        fieldLabels.push(label)
        fieldColors.push(parseInt(colors[label].slice(1),16))
      }
    } else if (key!=='trees') {
      const stops = scales[key]
      gradient = palettes.get(key)
      if (!gradient) {
        const palette = context.createLinearGradient(0,0,256,0)
        stops.forEach((color,i)=>palette.addColorStop(i/(stops.length-1),color))
        context.fillStyle = palette
        context.fillRect(0,0,256,1)
        gradient = context.getImageData(0,0,256,1).data
        palettes.set(key,gradient)
      }
      for (const value of environment[key]) {
        min = Math.min(min,value)
        max = Math.max(max,value)
      }
      const bar = document.createElement('i')
      bar.style.background = `linear-gradient(90deg,${stops.join(',')})`
      if (max===min) {
        bar.style.background = stops[0]
        legend.append(bar,measurement(key,min),' · uniform')
      } else legend.append(measurement(key,min),bar,measurement(key,max))
    }
    image ??= context.createImageData(width,width)
    const pixels = image.data
    const metres = span/width
    for (let v=0,p=0;v<width;v++) {
      const south = north+(v+0.5)*metres
      for (let u=0;u<width;u++,p+=4) {
        const east = west+(u+0.5)*metres
        const i = groundCell(district,east,south)
        const flags = zones[i]
        const road = flags & (Zone.Road|Zone.Rail)
        pixels[p+3] = 255
        if (gradient && (key!=='ice' || district.lake[i])) {
          const value = environment[key as Scalar][cell(environment,east,south)]
          const offset = Math.round((value-min)/(max-min || 1)*255)*4
          const shade = road ? 0.72 : 1
          pixels[p] = gradient[offset]*shade
          pixels[p+1] = gradient[offset+1]*shade
          pixels[p+2] = gradient[offset+2]*shade
        } else {
          let color = 0x253d37
          if (flags & Zone.Water) color = 0x326079
          if (flags & Zone.Building) color = 0x837974
          if (road) color = 0x989d90
          if (fieldIds[i] && fieldColors.length) {
            const id = fieldIds[i]-1
            const retired = environment.succession[cell(environment,east,south)]>=GRASS_COVER
            color = retired ? rewilded : fieldColors[id]
            categories.add(retired ? 'rewilded' : fieldLabels[id])
          }
          pixels[p] = color>>16
          pixels[p+1] = color>>8 & 255
          pixels[p+2] = color & 255
        }
      }
    }
    context.putImageData(image,0,0)
    if (key==='wind') drawWind(context,environment,west,north,metres)
    if (key==='trees' || key==='stages') {
      for (const site of trees) {
        const u = (site.x-west)/metres, v = (site.z-north)/metres
        if (u<0 || v<0 || u>width || v>width) continue
        const label = key==='trees' ? site.species : siteGrowth(site,state,cell(environment,site.x,site.z)).stage
        categories.add(label)
        context.fillStyle = colors[label]
        const radius = Math.max(1.7,(site.radius ?? 2)/metres)
        context.fillRect(u-radius,v-radius,radius*2,radius*2)
      }
    }
    for (const label of categories) {
      const entry = document.createElement('span')
      const swatch = document.createElement('i')
      swatch.style.background = colors[label]
      entry.append(swatch,label)
      legend.append(entry)
    }
    if (!legend.childNodes.length) legend.textContent = 'No mapped sites in this view.'
  }

  function sample(state:WorldState) {
    marker.style.left = `${100*(x-west)/span}%`
    marker.style.top = `${100*(z-north)/span}%`
    const i = groundCell(district,x,z)
    const grid = state.environment
    const local = cell(grid,x,z)
    const field = fieldIds[i]
    const specimen = tree>=0 ? trees[tree] : fields[field-1]
    const key = layer.value as Layer
    const ice = district.lake[i] ? measurement('ice',grid.ice[local]) : 'Not a lake'
    const wind = `${measurement('wind',grid.wind[local])} ${windDirection({windX:grid.windX[local],windZ:grid.windZ[local]})}`
    const succession = `${successionStage(grid.succession[local])} · ${percent(grid.succession[local])}`
    const water = !!(zones[i] & Zone.Water)
    let name = water ? 'Water' : 'Site'
    site.textContent = `${zoneName(zones[i])} · ${Math.abs(Math.round(x))} m ${x<0?'W':'E'} · ${Math.abs(Math.round(z))} m ${z<0?'N':'S'}`
    plant.replaceChildren()
    const title = document.createElement('strong')
    if (specimen) {
      const isTree = 'species' in specimen
      const kind = isTree ? specimen.species : specimen.crop
      const growth = siteGrowth(specimen,state,local)
      const id = isTree ? `Tree ${tree+1}` : `Field ${field}`
      const retired = !isTree && grid.succession[local]>=GRASS_COVER
      name = `${id} · ${kind}`
      title.textContent = retired ? `${id} · former ${kind} · ${growth.stage}` : `${name} · ${growth.stage}`
      const detail = document.createElement('p')
      const height = isTree && specimen.height ? `${specimen.height.toFixed(1)} m at baseline` : `${percent(growth.height)} of mature height`
      const age = isTree ? `${forestStage(specimen,state.hours)} · Est. ${measurement('age',treeAge(specimen,state.hours))} · ` : ''
      detail.textContent = `${age}${height} · cover ${percent(growth.density)} · bloom ${percent(growth.bloom)} · fruit ${percent(growth.fruit)} · timing ${specimen.offsetDays>0?'+':''}${specimen.offsetDays} d`
      plant.append(title,detail)
    }
    if (key==='provenance') {
      const reading=document.createElement('strong')
      reading.textContent=provenanceLabel(district.provenance,i,tree)
      site.append(reading)
    } else if (key==='trees' || key==='crops' || key==='stages') {
      if (!specimen) title.textContent = 'Select a colored field or tree'
      site.append(title)
    } else {
      const reading = document.createElement('strong')
      let value = measurement(key,grid[key][local])
      if (key==='ice') value = ice
      if (key==='wind') value = wind
      if (key==='succession') value = succession
      reading.textContent = `${layers[key]} · ${value}`
      site.append(reading)
    }
    if (moved) {
      history.select({x,z,water,lake:!!district.lake[i],specimen},name)
      sight.select(x,z)
      document.dispatchEvent(new CustomEvent('bocian:site',{detail:{x,z,tree,field}}))
    }
    localValues({
      'Temperature': measurement('temperature',grid.temperature[local]), 'Soil moisture': measurement('soil',grid.soil[local]),
      'Groundwater': percent(grid.groundwater[local]), 'Drought stress': percent(grid.drought[local]),
      'Snow depth': measurement('snow',grid.snow[local]), 'Lake ice': ice,
      'Wind': wind, 'Flood': percent(grid.flood[local]),
      'Precipitation': measurement('rain',grid.rain[local]), 'Surface wetness': percent(grid.wetness[local]),
      'Routed flow': measurement('flow',grid.flow[local]), 'Ponding': measurement('ponding',grid.ponding[local]),
      'Water level vs survey': measurement('waterLevel',grid.waterLevel[local]), 'Succession': succession,
    })
  }

  return (view:T.Camera,state:WorldState) => {
    camera = view
    if (!moved) history.step()
    sight.step()
    const now = performance.now()
    // The observer can enter or leave the fine patch while time is paused.
    if (moved || now-lastDetail>=250) {
      lastDetail = now
      const fine = state.detail?.sample(x,z)
      detail.hidden = !fine
      if (fine) {
        const text = `2 m detail · ${measurement('temperature',fine.temperature)} · wind ${measurement('wind',fine.wind)} · soil ${measurement('soil',fine.soil)} · wetness ${percent(fine.wetness)}`
        if (detail.textContent!==text) detail.textContent = text
      }
    }
    const minute=Math.floor(engine.hours*60)
    if (!changed && !moved && revision===state.revision && minute===lastMinute) return
    if (changed || now-lastDraw>=250) {
      if (changed || layer.value==='rain' || layer.value==='wind' ||
        (revision!==state.revision && layer.value!=='trees' && layer.value!=='provenance')) draw(state)
      lastMinute=minute
      changed = false
      lastDraw = now
      revision = state.revision
    } else if (!moved) return
    sample(state)
    moved = false
  }
}
