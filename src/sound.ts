import * as T from 'three/webgpu'
import type { District } from './generate'
import { clamp, Grid, Zone } from './land/grid'
import { cell, type WorldState } from './simulation/contracts'
import { DAY } from './simulation/models'
import { lightning } from './simulation/fronts'
import type { Voice } from './wildlife'
import { random } from './world'
import { SpatialIndex } from './spatial'

const TILE = 16 // metres, one representative source of each kind per tile
const TAU = 2*Math.PI

interface Mixer {
  update(camera:T.Camera,anchor:T.Vector3,plan:boolean,indoors:boolean,state:WorldState,night:number,hours:number,voices:readonly Voice[]):void
  mute():void
}

// OpenStax University Physics I, 17.2 and 17.7. Approximate a moving
// listener by the change in range to the actual motor. Reject discontinuities.
export function soundSpeed(temperature:number) {
  return 331*Math.sqrt(1+temperature/273.15)
}

export function doppler(previous:number,distance:number,dt:number,speedOfSound:number) {
  if (dt<=0 || dt>0.5) return 1
  const closing=(previous-distance)/dt
  return Math.abs(closing)>65 ? 1 : speedOfSound/(speedOfSound-closing)
}

// One real-time rumble per flash. Dropped strikes during fast-forward are
// consumed, not queued to play once the clock stops.
export function thunderClock() {
  let lastStrike:number|undefined, next=0
  return (id:number,now:number,distance:number,speedOfSound:number)=>{
    if (id===lastStrike) return
    lastStrike=id
    if (now<next) return
    const delay=distance/speedOfSound
    next=now+delay+4
    return delay
  }
}

export function insectActivity(day:number,temperature:number,wind:number,rain:number,night:number) {
  const season=clamp((day-95)/55)*clamp((305-day)/50)
  return season*clamp((temperature-10)/10)*clamp(1-wind/9)*clamp(1-rain/2)*(0.23+0.77*night)
}

// Rotate through audible animals instead of inventing a bird at a random tree.
export function caller(voices:readonly Voice[],eye:T.Vector3,night:number,start:number) {
  for (let i=0;i<voices.length;i++) {
    const voice=voices[(i+start)%voices.length]
    if (voice.feed>0.7 || voice.position.distanceToSquared(eye)>100**2) continue
    const nocturnal=voice.kind==='boar' || voice.kind==='fox'
    if (nocturnal && night<0.25 || !nocturnal && night>0.85 && voice.kind!=='roe') continue
    return voice
  }
}

// Do the map work once, and only for listeners who have opted in. Keep the
// deepest channel sample in each tile so a frozen bank doesn't silence a river.
function sources(district:District) {
  const {ground,trees,shore,lake,surface,clearance,zones} = district
  const grid = new Grid(ground.cols,ground.rows,ground.spacing)
  const height = grid.sample(ground.heights)
  const woods = new Map<number,T.Vector3>(), homes = new Map<number,T.Vector3>()
  const churches=new SpatialIndex<T.Vector3>(256)
  for (const [x,y,z] of district.soundSites.bells) churches.add(x,z,new T.Vector3(x,y,z))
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
  const river = new T.Vector3(), grass = new T.Vector3()
  const nearby = {trees:[] as T.Vector3[], homes:[] as T.Vector3[], river, flowing:false, grass, meadow:false}
  const last = new T.Vector3(Infinity,0,Infinity)
  let revision = -1
  function around(eye:T.Vector3,state:WorldState) {
    if (last.distanceToSquared(eye)<6**2 && revision===state.revision) return nearby
    revision = state.revision
    last.copy(eye)
    nearby.trees.length = nearby.homes.length = 0
    nearby.flowing = nearby.meadow = false
    // A short, fixed-radius search finds a real dry verge even on a treeless map.
    let verge = 32**2
    const col = Math.round((eye.x+grid.halfWidth)/grid.step)
    const row = Math.round((eye.z+grid.halfDepth)/grid.step)
    const stride = Math.max(1,Math.round(6/grid.step))
    for (let dx=-4;dx<=4;dx++) for (let dz=-4;dz<=4;dz++) {
      const u=col+dx*stride, v=row+dz*stride
      if (u<0 || v<0 || u>=grid.cols || v>=grid.rows) continue
      const i=v*grid.cols+u
      if (zones[i]&(Zone.Road|Zone.Water|Zone.Building|Zone.Rail) || clearance[i]<=0) continue
      const x=u*grid.step-grid.halfWidth, z=v*grid.step-grid.halfDepth
      const d=(x-eye.x)**2+(z-eye.z)**2
      if (d>=verge || d<5**2) continue
      verge=d
      grass.set(x,surface[i]+0.3,z)
      nearby.meadow=true
    }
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
      river.set(x,surface[i],z)
      nearby.flowing = true
    }
    // Only the first channel needs the nearest source. Other houses are
    // sampled uniformly for dog barks, so no complete sort is required.
    for (const sites of [nearby.trees,nearby.homes]) {
      let best=0
      for (let i=1;i<sites.length;i++) if (sites[i].distanceToSquared(eye)<sites[best].distanceToSquared(eye)) best=i
      if (best) [sites[0],sites[best]]=[sites[best],sites[0]]
    }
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
  const insects = clip(3,t=>{
    const u=t%0.42
    if (u>0.16 || t>2.5) return 0
    const pulse=Math.sin(Math.PI*(u%0.04)/0.04)**2
    return 0.075*pulse*Math.sin(TAU*(4410*t+0.24*Math.sin(75*t)))
  })
  let bass=0, crack=0
  const thunder = clip(3.8,(t,noise)=>{
    bass+=(noise-bass)*0.024
    crack+=(noise-crack)*0.21
    const tail=Math.exp(-1.32*t)*(1+0.35*Math.sin(13*t)+0.26*Math.sin(29*t))
    return Math.min(1,t*120)*(bass*tail*2+crack*0.52*Math.exp(-t*9))
  })
  const calls = {
    stork:clip(0.9,(t,noise)=>noise*0.44*Math.exp(-210*(t%0.064))),
    crane:clip(1.05,t=>{
      const u=t%0.53, phase=TAU*u*(660-220*u)+0.38*Math.sin(118*u)
      return 0.073*Math.sin(Math.PI*u/0.53)**2*(Math.sin(phase)+0.7*Math.sin(2*phase)+0.4*Math.sin(3*phase))
    }),
    duck:clip(0.8,(t,noise)=>{
      const u=t%0.4, phase=TAU*u*(365-250*u)
      return 0.075*Math.sin(Math.PI*u/0.4)**3*(Math.sin(phase)+Math.sin(3*phase)+0.42*noise)
    }),
    boar:clip(0.72,(t,noise)=>{
      const u=t%0.36
      return 0.15*Math.sin(Math.PI*u/0.36)**2*(Math.sin(TAU*u*(120-85*u))+0.55*noise)
    }),
    fox:clip(0.6,(t,noise)=>{
      const phase=TAU*t*(880-590*t)
      return 0.065*Math.sin(Math.PI*t/0.6)**2*(Math.sin(phase)+0.6*Math.sin(3*phase)+0.5*noise)
    }),
    roe:clip(0.4,(t,noise)=>0.17*Math.sin(Math.PI*t/0.4)**2*(Math.sin(TAU*t*(245-205*t))+0.8*noise)),
  }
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
  return {air,rain,water,rail,calls,insects,thunder,bark,bell}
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
  const roof = loop(samples.rain,1300,18), canopy = loop(samples.rain,4200,13)
  const insects = loop(samples.insects,6300,9)
  const trains = district.views.flatMap(({motor})=>motor ? [{motor,roll:loop(samples.rail,2900,48),distance:0}] : [])
  const events = new Set<AudioBufferSourceNode>()
  const thunder = thunderClock(), bolt = new T.Vector3()
  const ground = district.ground
  const elevation = new Grid(ground.cols,ground.rows,ground.spacing).sample(district.surface)
  let calling:Voice|undefined, animalPan:PannerNode|undefined
  function play(buffer:AudioBuffer,at:T.Vector3,range:number,rate:number,delay=0) {
    const sound = new AudioBufferSourceNode(context,{buffer,playbackRate:rate})
    const pan = panner(range)
    position(pan,at)
    sound.connect(pan)
    events.add(sound)
    sound.onended = () => {
      events.delete(sound)
      if (pan===animalPan) { calling=undefined; animalPan=undefined }
      pan.disconnect()
    }
    sound.start(context.currentTime+delay)
    return pan
  }
  const {listener} = context
  const forward = new T.Vector3(), up = new T.Vector3()
  let nextCall = 0.6, nextDog = 7, nextBell = 0
  const previousEye = new T.Vector3()
  let previousTime = -Infinity
  let previousHours:number|undefined
  let strikeMinute=-1, strikeRevision=-1
  let inside:boolean|undefined
  function update(camera:T.Camera,anchor:T.Vector3,plan:boolean,indoors:boolean,state:WorldState,night:number,hours:number,voices:readonly Voice[]) {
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
    const dt=now-previousTime
    const jump=previousHours!==undefined && (hours<previousHours || hours-previousHours>1)
    const moved=previousEye.distanceToSquared(eye)>Math.max(4,dt*65)**2
    if (jump || moved) {
      for (const sound of events) sound.stop()
      nextCall=now+0.4
    }
    previousTime=now; previousEye.copy(eye)
    const {environment} = state
    const site = cell(environment,eye.x,eye.z)
    const detail = state.detail?.sample(eye.x,eye.z)
    const windSpeed = detail?.wind ?? environment.wind[site]
    const temperature = detail?.temperature ?? environment.temperature[site]
    const precipitation = environment.rain[site]
    const speedOfSound = soundSpeed(temperature)
    const breeze = clamp(windSpeed/16)
    const gust = 1+0.19*Math.sin(now*1.2)+0.11*Math.sin(now*2.7)
    const wet = clamp(Math.sqrt(precipitation/5))*clamp((temperature+1)/2)
    const summer = clamp((state.daylight-8)/8)
    const {trees,homes,flowing,river:channel,grass,meadow} = around(eye,state)
    wind((0.08+0.57*breeze)*gust)
    rain(wet*0.26)
    roof(homes.length ? wet*0.6 : 0,homes[0],0.7)
    canopy(trees.length ? wet*(0.1+0.22*summer) : 0,trees[0],1.2)
    forest(trees.length ? (0.055+0.18*breeze)*(0.4+0.6*summer)*gust : 0,trees[0],0.5+breeze*0.6)
    const flow=flowing ? clamp(environment.flow[cell(environment,channel.x,channel.z)]/10) : 0
    river(flowing ? 0.29+0.18*flow : 0,channel,0.83+0.35*flow)
    const chirp=meadow ? insectActivity(state.day,temperature,windSpeed,precipitation,night) : 0
    insects(chirp*0.53,grass,0.82+0.28*clamp((temperature-10)/20))
    for (const train of trains) {
      const {motor}=train
      const speed=motor.speed/20
      const distance=eye.distanceTo(motor.position)
      const pitch=doppler(train.distance,distance,moved ? 0 : dt,speedOfSound)
      train.roll(0.86*Math.sqrt(speed),motor.position,(0.23+0.77*speed)*pitch)
      train.distance=distance
    }
    const minute=Math.floor(hours*60+1e-8)
    if (minute!==strikeMinute || strikeRevision!==state.revision) {
      strikeMinute=minute; strikeRevision=state.revision
      const strike=lightning(hours,environment)
      if (strike) {
        bolt.set(strike.x,elevation(strike.x,strike.z),strike.z)
        const delay=thunder(strike.id,now,eye.distanceTo(bolt),speedOfSound)
        if (delay!==undefined) play(samples.thunder,bolt,360,0.94+rng()*0.1,delay)
      }
    }
    // Real seconds: the animals still move when only the calendar is paused.
    if (animalPan && calling && voices.includes(calling)) position(animalPan,calling.position)
    if (now>=nextCall) {
      const activity=(0.45+0.55*summer)*(1-0.8*wet)*(1-breeze)
      const voice=activity>0.04 && caller(voices,eye,night,Math.floor(rng()*voices.length))
      if (voice) {
        calling=voice
        animalPan=play(samples.calls[voice.kind],voice.position,29,0.9+0.2*rng())
        nextCall=now+(voice.spread ? 2 : 3+rng()*4)/Math.max(0.25,activity)
      } else nextCall=now+0.65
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
      churches.within(eye.x,eye.z,580,tower=>{
        const d = tower.distanceToSquared(eye)
        if (d<distance) { closest=tower; distance=d }
      })
      if (closest) play(samples.bell,closest,105,1)
      nextBell = now+14
    }
  }
  function mute() {
    inside = undefined
    previousTime = -Infinity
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
  underground?: {active:boolean}
}

export function soundscape(district:District,button:HTMLButtonElement,view:ListenerView) {
  let context:AudioContext|undefined
  let mix:Mixer|undefined
  let enabled = false, timer = 0
  let below=false
  const handlers = new AbortController()
  const {signal} = handlers
  function sync() {
    button.setAttribute('aria-pressed',String(enabled))
    clearTimeout(timer)
    if (!context) return
    if (enabled && !below && !document.hidden) {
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
  return (camera:T.Camera,state:WorldState,night:number,hours:number,voices:readonly Voice[]) => {
    if (below!==!!view.underground?.active) {
      below=!!view.underground?.active
      sync()
    }
    if (!enabled || below || document.hidden) return
    const inside = view.mode==='walk' && view.doors?.indoors===true
    mix?.update(camera,view.target,view.mode==='plan',inside,state,night,hours,voices)
  }
}
