import * as T from 'three/webgpu'

interface Disposable { dispose():void }
const owners = new WeakMap<T.Object3D,Resources>()
const references = new WeakMap<Disposable,number>()

// Capture each district once after assembly, before unloading any other district.
// Shared primitives, train parts and material maps count once per live owner.
export function resources(root:T.Object3D) {
  let owner = owners.get(root)
  if (!owner) {
    owner = new Resources(root)
    owners.set(root,owner)
  }
  return owner
}

export function releaseResources(root:T.Object3D) {
  resources(root).dispose()
}

class Resources {
  private assets = new Set<Disposable>()
  private children = new Set<Resources>()
  private parent?:Resources
  private released = false

  constructor(private root:T.Object3D) {}

  // Register off-graph resources at creation: TSL textures, alternative
  // materials, reflectors and passes (which own their own render targets).
  own(...assets:(Disposable|T.Material[])[]) {
    for (const asset of assets) {
      if (Array.isArray(asset)) for (const material of asset) this.retain(material)
      else this.retain(asset)
    }
  }

  private retain(asset:Disposable) {
    // Three's renderer destroys the colour and depth attachments with the target.
    if (asset instanceof T.Texture && asset.renderTarget) asset = asset.renderTarget
    if (this.assets.has(asset)) return
    this.assets.add(asset)
    references.set(asset,(references.get(asset) ?? 0)+1)
    if (asset instanceof T.Material) this.textures(asset)
  }

  private textures(material:T.Material) {
    for (const field of Object.values(material)) if (field instanceof T.Texture) this.retain(field)
    if (material instanceof T.ShaderMaterial) {
      for (const {value} of Object.values(material.uniforms)) if (value instanceof T.Texture) this.retain(value)
    }
  }

  // A temporary room can leave the scene graph before it is unloaded.
  // Its owner stays reachable until either the room or the district is released.
  attach(room:T.Object3D) {
    this.root.add(room)
    this.include(resources(room))
  }

  private include(child:Resources) {
    child.parent?.children.delete(child)
    child.parent = this
    this.children.add(child)
    child.capture()
  }

  capture() {
    this.visit(this.root)
  }

  private visit(object:T.Object3D) {
    if (object instanceof T.Scene) {
      if (object.background instanceof T.Texture) this.retain(object.background)
      if (object.environment) this.retain(object.environment)
      if (object.overrideMaterial) this.retain(object.overrideMaterial)
    } else if (object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points) {
      this.retain(object.geometry)
      if (Array.isArray(object.material)) this.own(object.material)
      else this.retain(object.material)
      // InstancedMesh.dispose releases per-mesh buffers independently of geometry.
      if (object instanceof T.InstancedMesh) this.retain(object)
    } else if (object instanceof T.Light) {
      this.retain(object)
      if (object instanceof T.SpotLight && object.map) this.retain(object.map)
    }
    for (const child of object.children) {
      const owner = owners.get(child)
      if (owner) this.include(owner)
      else this.visit(child)
    }
  }

  dispose() {
    if (this.released) return
    this.released = true
    // Regrowth, flood surfaces and photo effects can appear long after setup.
    this.capture()
    for (const asset of this.assets) if (asset instanceof T.Material) this.textures(asset)
    this.root.removeFromParent()
    this.parent?.children.delete(this)
    this.parent = undefined
    for (const child of this.children) child.dispose()
    this.root.clear()
    for (const asset of this.assets) {
      const count = references.get(asset)!
      if (count>1) references.set(asset,count-1)
      else {
        references.delete(asset)
        asset.dispose()
      }
    }
    this.assets.clear()
  }
}
