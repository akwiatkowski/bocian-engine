import { generate } from './generate'
import { options } from './options'

// The engine consumes semantic scenes. Only this adapter knows about render3d gzip.
self.onmessage = (event: MessageEvent<{url:string; search:string}>) => {
  // A rejected async handler doesn't dispatch Worker.onerror on the host.
  build(event.data.url,event.data.search).catch(error => self.postMessage({error: String(error)}))
}

async function build(url: string, search: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Map request failed (${response.status})`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  const text = gzip ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(bytes)
  const {style} = options(new URLSearchParams(search))
  const world = JSON.parse(text)
  const start = performance.now()
  const district = generate(world,style)
  const generationMs = performance.now()-start
  const buffers = new Set<ArrayBufferLike>([district.landing.buffer, district.surface.buffer, district.ground.colors.buffer,
    district.ground.heights.buffer, district.trunks.buffer, district.zones.buffer, district.fieldIds.buffer,
    district.shore.buffer, district.level.buffer, district.lake.buffer, district.clearance.buffer])
  buffers.add(district.horizons.solid.buffer)
  buffers.add(district.horizons.leafy.buffer)
  buffers.add(district.provenance.cells.buffer)
  buffers.add(district.provenance.trees.buffer)
  for (const route of district.routes) buffers.add(route.points.buffer)
  for (const tile of district.tiles) {
    for (const data of Object.values(tile.parts)) buffers.add(data.buffer)
    if (tile.cover) buffers.add(tile.cover.buffer)
    for (const data of Object.values(tile.sites ?? {})) buffers.add(data.buffer)
  }
  self.postMessage({...district,generationMs}, { transfer: [...buffers] as ArrayBuffer[] })
}
