import * as T from 'three/webgpu'
import type { District } from './generate'
import { clamp, Grid } from './land/grid'
import { cell, type WorldState } from './simulation/contracts'
import { DAY } from './simulation/models'
import { random } from './world'

const TILE = 16 // metres, one representative source of each kind per tile
const TAU = 2*Math.PI

interface Mixer {
  update(camera:T.Camera,anchor:T.Vector3,plan:boolean,indoors:boolean,state:WorldState,night:number,hours:number):void
  mute():void
}

// Do the map work once, and only for listeners who have opted in. Keep the
// deepest channel sample in each tile so a frozen bank doesn't silence a river.
function sources(district:District) {
  const {ground,trees,shore,lake,level,clearance} = district
  const grid = new Grid(ground.cols,ground.rows,ground.spacing)
  const height = grid.sample(ground.heights)
  const woods = new Map<number,T.Vector3>(), homes = new Map<number,T.Vector3>()
  const churches = district.soundSites.bells.map(site=>new T.Vector3(...site))
  const rivers = new Map<number,number>()
  function tile(x:number,z:number) {
    return Math.floor(x/TILE)*65536+Math.floor(z/TILE)
  }
  for (const tree of trees) {
    const {x,z} = tree
    const key = tile(x,z)
    if (!woods.has(key)) woods.set(key,new T.Vector3(x,height(x,z)+(tree.height ?? 8)*0.7,z))
  }
  for (const [x,y,z] of district.soundSites.homes) homes.set(tile(x,z),new T.Vector3(x,y,z))
  for (let i=0;i<shore.length;i++) {
    if (shore[i]>=0 || lake[i]) continue
    const x = (i%grid.cols)*grid.step-grid.halfWidth
    const z = Math.floor(i/grid.cols)*grid.step-grid.halfDepth
    const key = tile(x,z), previous = rivers.get(key)
    if (previous===undefined || shore[i]<shore[previous]) rivers.set(key,i)
  }
  const river = new T.Vector3()
  const nearby = {trees:[] as T.Vector3[], homes:[] as T.Vector3[], river, flowing:false}
  const last = new T.Vector3(Infinity,0,Infinity)
  let revision = -1
  function around(eye:T.Vector3,state:WorldState) {
    if (last.distanceToSquared(eye)<6**2 && revision===state.revision) return nearby
    revision = state.revision
    last.copy(eye)
    nearby.trees.length = nearby.homes.length = 0
    nearby.flowing = false
    const center = tile(eye.x,eye.z)
    let nearest = 96**2
    for (let dx=-6;dx<=6;dx++) for (let dz=-6;dz<=6;dz++) {
      const key = center+dx*65536+dz
      const tree = woods.get(key), home = homes.get(key)
      if (tree && tree.distanceToSquared(eye)<100**2) nearby.trees.push(tree)
      if (home && home.distanceToSquared(eye)<115**2) nearby.homes.push(home)
      const i = rivers.get(key)
      if (i===undefined || clearance[i]>=0) continue
      const x = (i%grid.cols)*grid.step-grid.halfWidth
      const z = Math.floor(i/grid.cols)*grid.step-grid.halfDepth
      const distance = (x-eye.x)**2+(z-eye.z)**2
      if (distance>=nearest) continue
      nearest = distance
      river.set(x,level[i]+state.memory.waterLevel,z)
      nearby.flowing = true
    }
    nearby.trees.sort((a,b)=>a.distanceToSquared(eye)-b.distanceToSquared(eye))
    return nearby
  }
  return {around,churches}
}

// Render short original waveforms once. No audio-thread JS or downloads.
function recordings(context:AudioContext) {
  const rng = random(5023)
  const rate = 24000
  function clip(seconds:number,sample:(t:number,noise:number)=>number,channels=1) {
    const audio = context.createBuffer(channels,Math.round(seconds*rate),rate)
    for (let channel=0;channel<channels;channel++) {
      const samples = audio.getChannelData(channel)
      for (let i=0;i<samples.length;i++) samples[i] = sample(i/rate,rng()*2-1)
    }
    return audio
  }
  const air = clip(4,(_,noise)=>noise,2)
  let drop = 0
  const rain = clip(4,(_,noise)=>{
    drop = rng()<0.003 ? rng() : drop*0.993
    return noise*(0.24+drop)
  },2)
  let eddy = 0, phase = 0
  const water = clip(5,(_,noise)=>{
    eddy = rng()<0.001 ? rng() : eddy*0.998
    phase += TAU*(1100-650*eddy)/rate
    return noise*0.55+0.21*eddy*Math.sin(phase)
  })
  let rumble = 0
  const rail = clip(1.2,(t,noise)=>{
    // Two axles, 2.24 m apart at the reference speed of 20 m/s.
    const joint = t%0.6
    const knock = Math.exp(-joint*51)+(joint>0.112 ? Math.exp(-(joint-0.112)*58) : 0)
    rumble += (noise-rumble)*0.065
    return rumble+0.052*Math.sin(TAU*235*t)+knock*(noise*0.45+0.25*Math.sin(TAU*140*t))
  })
  const song = clip(0.72,t=>{
    const note = Math.floor(t/0.18), u = t%0.18
    if (u>0.125) return 0
    const sweep = note%2 ? 3650-5300*u : 2380+6200*u
    return 0.075*Math.sin(Math.PI*u/0.125)**2*Math.sin(TAU*u*(sweep+note*80))
  })
  const bark = clip(0.8,(t,noise)=>{
    const u = t%0.4
    if (u>0.23) return 0
    const voice = TAU*u*((t<0.4 ? 235 : 210)-285*u)+0.13*Math.sin(115*u)
    const throat = Math.sin(voice)+0.75*Math.sin(3*voice)+0.5*Math.sin(5*voice)
    return 0.09*Math.sin(Math.PI*u/0.23)*(throat+noise*0.8)
  })
  const bell = clip(5,t=>{
    // Hum, prime, minor third, fifth and nominal decay at different rates.
    const angle = TAU*330*t
    const body = Math.sin(angle*0.5)*0.54+Math.sin(angle)+0.35*Math.sin(angle*1.004)
    const strike = Math.sin(angle*1.19)+0.6*Math.sin(angle*1.51)+Math.sin(angle*2.02)
    return 0.082*Math.min(1,t*220)*(body*Math.exp(-t*1.35)+strike*Math.exp(-t*3.1))
  })
  return {air,rain,water,rail,song,bark,bell}
}

function position(node:AudioListener|PannerNode,p:T.Vector3) {
  node.positionX.value = p.x
  node.positionY.value = p.y
  node.positionZ.value = p.z
}

function mixer(context:AudioContext,district:District):Mixer {
  const samples = recordings(context)
  const {around,churches} = sources(district)
  const rng = random(1781)
  const master = new GainNode(context,{gain:0})
  const walls = new BiquadFilterNode(context,{frequency:16000,Q:-3})
  walls.connect(master).connect(context.destination)
  function panner(range:number) {
    const pan = new PannerNode(context,{refDistance:range,distanceModel:'inverse'})
    pan.connect(walls)
    return pan
  }
  function loop(buffer:AudioBuffer,frequency:number,range=0) {
    const sound = new AudioBufferSourceNode(context,{buffer,loop:true})
    const filter = new BiquadFilterNode(context,{frequency,Q:-3})
    const volume = new GainNode(context,{gain:0})
    const pan = range ? panner(range) : undefined
    sound.connect(filter).connect(volume).connect(pan ?? walls)
    sound.start(0,rng()*buffer.duration)
    let lastGain = 0, lastRate = 1
    return (gain:number,at?:T.Vector3,rate=1) => {
      if (at && pan) position(pan,at)
      if (gain!==lastGain) volume.gain.setTargetAtTime(gain,context.currentTime,0.12)
      if (rate!==lastRate) sound.playbackRate.setTargetAtTime(rate,context.currentTime,0.08)
      lastGain = gain
      lastRate = rate
    }
  }
  const wind = loop(samples.air,240), rain = loop(samples.rain,7500)
  const forest = loop(samples.air,4400,26), river = loop(samples.water,2300,35)
  const trains = district.views.flatMap(({motor})=>motor ? [{motor,roll:loop(samples.rail,2900,48)}] : [])
  const events = new Set<AudioBufferSourceNode>()
  function play(buffer:AudioBuffer,at:T.Vector3,range:number,rate:number) {
    const sound = new AudioBufferSourceNode(context,{buffer,playbackRate:rate})
    const pan = panner(range)
    position(pan,at)
    sound.connect(pan)
    events.add(sound)
    sound.onended = () => { events.delete(sound); pan.disconnect() }
    sound.start()
  }
  const {listener} = context
  const forward = new T.Vector3(), up = new T.Vector3()
  let nextBird = 0.6, nextDog = 7, nextBell = 0
  let previousHours:number|undefined
  let inside:boolean|undefined
  function update(camera:T.Camera,anchor:T.Vector3,plan:boolean,indoors:boolean,state:WorldState,night:number,hours:number) {
    const eye = plan ? anchor : camera.position
    position(listener,eye)
    forward.set(0,0,-1).applyQuaternion(camera.quaternion)
    up.set(0,1,0).applyQuaternion(camera.quaternion)
    listener.forwardX.value = forward.x; listener.forwardY.value = forward.y; listener.forwardZ.value = forward.z
    listener.upX.value = up.x; listener.upY.value = up.y; listener.upZ.value = up.z
    const now = context.currentTime
    if (inside!==indoors) {
      inside = indoors
      master.gain.setTargetAtTime(indoors ? 0.31 : 0.85,now,0.09)
      walls.frequency.setTargetAtTime(indoors ? 780 : 16000,now,0.06)
    }
    const {environment,weather,memory} = state
    const site = cell(environment,eye.x,eye.z)
    const breeze = clamp(environment.wind[site]/16)
    const gust = 1+0.19*Math.sin(now*1.2)+0.11*Math.sin(now*2.7)
    const wet = clamp(Math.sqrt(weather.rain/5))*clamp((environment.temperature[site]+1)/2)
    const summer = clamp((state.daylight-8)/8)
    const {trees,homes,flowing,river:channel} = around(eye,state)
    wind((0.08+0.57*breeze)*gust)
    rain(wet*0.31)
    forest(trees.length ? (0.055+0.18*breeze)*(0.4+0.6*summer)*gust : 0,trees[0],0.5+breeze*0.6)
    river(flowing ? 0.29+0.18*memory.flood : 0,channel,0.83+0.35*memory.flood)
    for (const {motor,roll} of trains) {
      const speed = motor.speed/20
      roll(0.86*Math.sqrt(speed),motor.position,0.23+0.77*speed)
    }
    // Animal intervals use real seconds: they keep moving on a paused calendar.
    if (now>=nextBird) {
      const activity = (1-night)*(0.24+0.76*summer)*(1-0.8*wet)*(1-breeze)
      if (trees.length && activity>0.04) {
        const perch = trees[Math.floor(rng()*Math.min(12,trees.length))]
        play(samples.song,perch,28,0.67+0.5*rng())
        nextBird = now+(1.6+rng()*3)/Math.max(0.22,activity)
      } else nextBird = now+1
    }
    if (now>=nextDog) {
      if (homes.length) play(samples.bark,homes[Math.floor(rng()*homes.length)],34,0.81+rng()*0.32)
      nextDog = now+(homes.length ? 23+rng()*32 : 5)
    }
    // One toll at the current hour, never a queue of hours missed during a seek.
    const hour = Math.floor(hours)
    const crossed = previousHours===undefined ? hours===hour : previousHours<hour && hours-previousHours<=1
    previousHours = hours
    if (crossed && hour%DAY>=6 && hour%DAY<=21 && now>=nextBell) {
      let closest:T.Vector3|undefined
      let distance = 580**2
      for (const tower of churches) {
        const d = tower.distanceToSquared(eye)
        if (d<distance) { closest=tower; distance=d }
      }
      if (closest) play(samples.bell,closest,105,1)
      nextBell = now+14
    }
  }
  function mute() {
    inside = undefined
    master.gain.setTargetAtTime(0,context.currentTime,0.009)
    for (const sound of events) sound.stop(context.currentTime+0.08)
  }
  return {update,mute}
}

// Only walkthroughs with interactive interiors have a door controller.
interface ListenerView {
  target:T.Vector3
  mode:string
  doors?: {indoors:boolean}
}

export function soundscape(district:District,button:HTMLButtonElement,view:ListenerView) {
  let context:AudioContext|undefined
  let mix:Mixer|undefined
  let enabled = false, timer = 0
  const handlers = new AbortController()
  const {signal} = handlers
  function sync() {
    button.setAttribute('aria-pressed',String(enabled))
    clearTimeout(timer)
    if (!context) return
    if (enabled && !document.hidden) {
      void context.resume().catch(error=>{
        if (signal.aborted) return
        console.error('Unable to resume landscape sound',error)
        enabled = false
        sync()
      })
    } else {
      mix?.mute()
      timer = window.setTimeout(()=>context?.suspend(),100)
    }
  }
  function dispose() {
    handlers.abort()
    clearTimeout(timer)
    void context?.close()
    context = undefined
    mix = undefined
  }
  button.disabled = typeof AudioContext==='undefined'
  button.addEventListener('click',()=>{
    try {
      context ??= new AudioContext()
      enabled = !enabled
      sync()
      mix ??= mixer(context,district)
    } catch (error) {
      console.error('Unable to start landscape sound',error)
      enabled = false
      button.disabled = true
      dispose()
      sync()
    }
  },{signal})
  document.addEventListener('visibilitychange',sync,{signal})
  window.addEventListener('pagehide',event=>{ if (!event.persisted) dispose() },{signal})
  import.meta.hot?.dispose(dispose)
  return (camera:T.Camera,state:WorldState,night:number,hours:number) => {
    if (!enabled || document.hidden) return
    const inside = view.mode==='walk' && view.doors?.indoors===true
    mix?.update(camera,view.target,view.mode==='plan',inside,state,night,hours)
  }
}
