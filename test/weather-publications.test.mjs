import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {LiveClock}=await vite.ssrLoadModule('/src/simulation/live.ts')
const {historySamples}=await vite.ssrLoadModule('/src/simulation/history.ts')
const {difference}=await vite.ssrLoadModule('/src/scenarios.ts')

// A wooded channel with a cultivable strip beyond each bank.
function creek() {
  const cols=61,n=cols*cols
  const heights=new Float32Array(n),shore=new Float32Array(n),level=new Float32Array(n),zones=new Uint8Array(n)
  for (let i=0;i<n;i++) {
    const x=(i%cols-30)*2,z=(Math.floor(i/cols)-30)*2
    shore[i]=Math.abs(z)-3
    level[i]=12+x*0.002
    heights[i]=level[i]+Math.min(1.5,shore[i]*0.1)
    zones[i]=shore[i]<0 ? 2 : shore[i]<25 ? 1 : 64 // water, forest, farm
  }
  return {cols,rows:cols,spacing:2,heights,zones,shore,level}
}

test('live publications retain the survey across seeks and combine superseded weather and land edits',async t=>{
  // Run both real message handlers over a structured-cloning channel in Node.
  const {port1,port2}=new MessageChannel()
  globalThis.self=port1
  globalThis.Worker=function Worker() { return port2 }
  globalThis.window=new EventTarget()
  t.after(()=>{
    port1.close(); port2.close()
    delete globalThis.self
    delete globalThis.Worker
    delete globalThis.window
  })
  await vite.ssrLoadModule('/src/simulation/worker.ts')
  let message
  port2.addEventListener('message',event=>{ message=event.data })
  const live=await LiveClock.start(creek(),{hours:0,timeline:[],fog:null,rewildSince:null,speed:0})
  live.focus(0,0,true)
  const initial=live.state.environment, winter=initial.ponding.slice()
  assert.ok(initial.beaverDams[0].basin.some(site=>site.k!==initial.beaverDams[0].cell))
  async function compare() {
    await live.whenSettled()
    const fork=live.fork()
    fork.focus(0,0,true)
    assert.equal(difference(fork.state,live.state),null)
    assert.deepEqual(live.state.detail.sample(0,0),fork.state.detail.sample(0,0))
    assert.equal(live.state.environment.beaverDams,initial.beaverDams)
    assert.equal(live.state.environment.bed,initial.bed)
    assert.deepEqual(initial.ponding,winter)
  }

  live.seek(4680)
  await compare()
  assert.notDeepEqual(live.state.environment.ponding,winter)
  for (const layer of ['bed','retention','exposure','shelter','beaverDams','succession']) assert.ok(!(layer in message.grid))
  live.seek(4681)
  live.seek(4681.5)
  await compare()
  assert.equal(live.hours,4681.5)
  assert.ok(message.air.wind && !message.grid)
  live.seek(4681.75)
  live.setFog(0.7)
  await compare()
  assert.equal(live.state.weather.fog,0.7)
  assert.deepEqual(message.grid,{})
  live.seek(4681.751)
  await compare()
  assert.deepEqual(message,{hours:4681.751})

  live.setRewildSince(0)
  live.setFog(null)
  await compare()
  assert.ok(live.state.environment.succession.some(fraction=>fraction>0))
  live.setScenario('flood')
  live.seek(4682)
  await compare()
  assert.equal(live.state.scenario,'flood')
  const site={x:0,z:0,lake:false,water:true}
  const history=await new Promise(resolve=>live.history(site,3,resolve))
  assert.deepEqual(history,[...historySamples(live.fork(),site,3)])
  live.setRewildSince(null)
  await compare()
  assert.ok(live.state.environment.succession.every(fraction=>fraction===0))
  live.seek(0)
  await compare()
})
