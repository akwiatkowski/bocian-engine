import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const {generate} = await vite.ssrLoadModule('/src/generate.ts')

// A small stand beside a pond, at the same two-metre resolution as render3d.
// Keep the real scene schema; replace spatial layers so tests are independent of
// the particular buildings and paths in the current data export.
const source = JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
const size = 100, samples = size/2+1
const stand = Object.fromEntries(Object.entries(source).map(([k,v])=>[k,Array.isArray(v) ? [] : v]))
stand.sizeMeters=size
stand.terrain={cols:samples,rows:samples,resolution:2,heights:Array(samples*samples).fill(0)}
stand.forests=[[[-50,-50],[50,-50],[50,50],[-50,50]]]
stand.forestLeaf=['needleleaf']
stand.water=[[[-18,-20],[18,-20],[18,20],[-18,20]]]
stand.waterways=[{path:[[-50,0],[50,0]],width:6}]

const winter=generate(stand,'winter','European')
test('snow-covered crowns cannot span the entire map',()=>{
  let widest=0
  for (const {parts} of winter.tiles) {
    const data=parts.blob
    if (!data) continue
    // Scale is encoded by the length of each basis column of the instance matrix.
    for (let i=0;i<data.length;i+=13) for(let j=i;j<i+9;j+=3) {
      widest=Math.max(widest,Math.hypot(data[j],data[j+1],data[j+2]))
    }
  }
  assert.ok(widest>0 && widest<size/2,`largest crown or rock radius: ${widest} m`)
})

test('ice opens a route onto the pond, but not across the running channel',()=>{
  const summer=generate(stand,'summer','European')
  const pond=20*samples+25, stream=25*samples+25
  assert.equal(summer.landing[pond],2)
  assert.equal(winter.landing[pond],1)
  assert.equal(winter.landing[stream],2)
})
