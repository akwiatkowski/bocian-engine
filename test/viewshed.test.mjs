import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {Sightlines,MAP_SIZE,VISIBLE,HIDDEN,MIST} = await vite.ssrLoadModule('/src/sightlines.ts')
const {plants} = await vite.ssrLoadModule('/src/simulation/plants.ts')
const summer = Object.freeze({revision:1,day:195,memory:{heat:1180},weather:{fog:0},plants})
const winter = Object.freeze({...summer,revision:2,day:15,memory:{heat:0}})
const flat = {height:()=>12}
const observer = Object.freeze({x:-40,z:0,height:1.68})
const target = Object.freeze({x:40,z:0,height:0})
const district = {size:120,trees:[],obstacles:[]}

test('terrain behind a crest is hidden until the target is raised',()=>{
  const survey = new Sightlines(district,{height:x=>12+Math.max(0,8-Math.abs(x))})
  const profile = survey.profile(observer,target,summer)
  assert.equal(profile.blocker,'terrain')
  assert.ok(profile.at>32 && profile.at<34)
  assert.equal(profile.distance,80)
  assert.equal(profile.bearing,90)
  assert.equal(profile.eye,13.68)
  assert.equal(profile.end,12)
  assert.equal(survey.profile(observer,{...target,height:20},summer).blocker,undefined)
  const {pixels,skyline} = survey.panorama(observer,summer)
  const middle = MAP_SIZE**2/2+MAP_SIZE/2
  assert.equal(pixels[middle-24],VISIBLE)
  assert.equal(pixels[middle+24],HIDDEN)
  assert.ok(skyline[90]>8 && skyline[90]<10)
  assert.ok(skyline[0]<0)
})

test('roof height and the surveyed polygon, not its bounding box, determine obstruction',()=>{
  const building = {x:0,z:0,height:9,ring:[[-8,4],[0,-4],[8,4]]}
  const survey = new Sightlines({...district,obstacles:[building]},flat)
  const profile = survey.profile(observer,target,summer)
  assert.equal(profile.blocker,'building')
  assert.ok(Math.abs(profile.at-36)<0.3)
  assert.equal(survey.profile({...observer,height:22},target,summer).blocker,undefined)
  assert.equal(survey.profile({...observer,x:5,z:-2},{...target,z:-2},summer).blocker,undefined)
  const {skyline,coverage} = survey.panorama(observer,summer)
  assert.ok(skyline[90]>11 && skyline[90]<12)
  assert.ok(coverage>0 && coverage<1)
})

test('a sightline can pass beneath a crown, through a bare birch, but not a trunk or evergreen',()=>{
  const tree = {x:0,z:1,height:12,radius:3,species:'birch',offsetDays:0}
  const survey = new Sightlines({...district,trees:[tree]},flat)
  const eye = {...observer,height:8}, end = {...target,height:8}
  assert.equal(survey.profile(observer,target,summer).blocker,undefined)
  assert.equal(survey.profile(eye,end,summer).blocker,'foliage')
  const leafOn = survey.panorama(eye,summer)
  assert.equal(survey.profile(eye,end,winter).blocker,undefined)
  const bare = survey.panorama(eye,winter)
  assert.ok(leafOn.skyline[90]>0 && bare.skyline[90]<0)
  assert.ok(leafOn.coverage<bare.coverage)
  assert.equal(survey.profile({...observer,z:1},{...target,z:1},winter).blocker,'trunk')
  const evergreen = new Sightlines({...district,trees:[{...tree,species:'pine'}]},flat)
  assert.equal(evergreen.profile(eye,end,winter).blocker,'foliage')
})

test('fog cuts off the map, profile and skyline before a distant ridge',()=>{
  const survey = new Sightlines({...district,size:400},{height:x=>x>90 ? 24 : 0})
  const fog = {...summer,revision:3,weather:{fog:1}}
  const end = {...target,x:110}
  const profile = survey.profile(observer,end,fog)
  assert.equal(profile.blocker,'fog')
  assert.ok(profile.at>90 && profile.at<95)
  const clear = survey.panorama(observer,summer), mist = survey.panorama(observer,fog)
  const east = MAP_SIZE**2/2+MAP_SIZE/2+25
  assert.equal(clear.pixels[east],VISIBLE)
  assert.equal(mist.pixels[east],MIST)
  assert.ok(clear.skyline[90]>0 && mist.skyline[90]<0)
  assert.ok(clear.coverage>mist.coverage)
})

test('a corner observer sees all flat ground in the district and no skyline beyond its edges',()=>{
  const survey = new Sightlines(district,flat)
  const corner = {...observer,x:-60,z:-60}
  const {coverage,skyline} = survey.panorama(corner,summer)
  assert.equal(coverage,1)
  assert.ok(Number.isNaN(skyline[315]))
  assert.ok(skyline[135]<0)
  assert.equal(survey.profile(corner,{...corner,height:0},summer).blocker,undefined)
})
