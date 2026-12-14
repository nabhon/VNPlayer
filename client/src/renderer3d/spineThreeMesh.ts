import * as THREE from "three";
import spine from "../vendor/spine38/spine-core.js";

const QUAD_TRIANGLES = [0, 1, 2, 2, 3, 0];

/**
 * Wraps a THREE.Texture inside Spine 3.8's Texture abstraction so TextureAtlas
 * can bind atlas pages to Three.js materials.
 */
class ThreeSpineTexture extends spine.Texture {
  readonly threeTexture: THREE.Texture;

  constructor(image: HTMLImageElement) {
    super(image);
    const tex = new THREE.Texture(image);
    // Spine atlas UVs have v=0 at top, matching Three.js when flipY = false
    tex.flipY = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.premultiplyAlpha = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.threeTexture = tex;
  }

  setFilters(minFilter: spine.TextureFilter, magFilter: spine.TextureFilter): void {
    this.threeTexture.minFilter =
      minFilter === spine.TextureFilter.Nearest ? THREE.NearestFilter : THREE.LinearFilter;
    this.threeTexture.magFilter =
      magFilter === spine.TextureFilter.Nearest ? THREE.NearestFilter : THREE.LinearFilter;
    this.threeTexture.needsUpdate = true;
  }

  setWraps(uWrap: spine.TextureWrap, vWrap: spine.TextureWrap): void {
    this.threeTexture.wrapS =
      uWrap === spine.TextureWrap.Repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    this.threeTexture.wrapT =
      vWrap === spine.TextureWrap.Repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    this.threeTexture.needsUpdate = true;
  }

  dispose(): void {
    this.threeTexture.dispose();
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load Spine texture: ${url}`));
    img.src = url;
  });
}

function parseAtlasImageNames(atlasText: string): string[] {
  const lines = atlasText.split(/\r?\n/);
  const images: string[] = [];
  let expectPageName = true;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      expectPageName = true;
      continue;
    }
    if (expectPageName) {
      images.push(line);
      expectPageName = false;
    }
  }
  return images;
}

interface DrawBatch {
  texture: THREE.Texture;
  blendMode: spine.BlendMode;
  positions: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

export interface SpineMeshOptions {
  /** World scale applied to Spine pixels (default 0.0045 -> ~1.5-2.0 Three.js units tall). */
  scale?: number;
  /** Default animation mix duration in seconds. */
  defaultMix?: number;
}

/**
 * Custom TypeScript Spine 3.8 -> Three.js (r187+) mesh renderer.
 * Batches slots sharing texture + blendMode into minimal BufferGeometry draw calls.
 */
export class SpineThreeMesh extends THREE.Group {
  readonly skeleton: spine.Skeleton;
  readonly state: spine.AnimationState;
  readonly atlas: spine.TextureAtlas;
  readonly animationNames: string[];

  private readonly clipper = new spine.SkeletonClipping();
  private readonly textures: ThreeSpineTexture[];
  private readonly materialCache = new Map<string, THREE.MeshBasicMaterial>();
  private readonly meshPool: THREE.Mesh[] = [];
  private readonly tempVerts = new Float32Array(2048);
  private currentAnimation: string | null = null;
  private disposed = false;

  constructor(
    skeletonData: spine.SkeletonData,
    atlas: spine.TextureAtlas,
    textures: ThreeSpineTexture[],
    options: SpineMeshOptions = {}
  ) {
    super();
    this.atlas = atlas;
    this.textures = textures;
    this.skeleton = new spine.Skeleton(skeletonData);
    this.skeleton.setToSetupPose();

    const stateData = new spine.AnimationStateData(skeletonData);
    stateData.defaultMix = options.defaultMix ?? 0.2;
    this.state = new spine.AnimationState(stateData);
    this.animationNames = skeletonData.animations.map((a) => a.name);

    const s = options.scale ?? 0.0045;
    this.scale.set(s, s, s);
  }

  static async load(
    skelUrl: string,
    atlasUrl: string,
    options: SpineMeshOptions = {}
  ): Promise<SpineThreeMesh> {
    const [atlasRes, skelRes] = await Promise.all([fetch(atlasUrl), fetch(skelUrl)]);
    if (!atlasRes.ok) throw new Error(`Failed to fetch atlas (${atlasRes.status}): ${atlasUrl}`);
    if (!skelRes.ok) throw new Error(`Failed to fetch skel (${skelRes.status}): ${skelUrl}`);

    const [atlasText, skelBuf] = await Promise.all([atlasRes.text(), skelRes.arrayBuffer()]);

    const baseUrl = atlasUrl.slice(0, atlasUrl.lastIndexOf("/") + 1);
    const pageNames = parseAtlasImageNames(atlasText);
    const loadedTextures = new Map<string, ThreeSpineTexture>();
    const textureList: ThreeSpineTexture[] = [];

    await Promise.all(
      pageNames.map(async (pageName) => {
        const imgUrl = baseUrl + encodeURIComponent(pageName);
        const img = await loadImage(imgUrl);
        const tex = new ThreeSpineTexture(img);
        loadedTextures.set(pageName, tex);
        textureList.push(tex);
      })
    );

    const atlas = new spine.TextureAtlas(atlasText, (path: string) => {
      const tex = loadedTextures.get(path);
      if (!tex) {
        throw new Error(`Spine atlas page not loaded: ${path}`);
      }
      return tex;
    });

    const loader = new spine.AtlasAttachmentLoader(atlas);
    const skelBytes = new Uint8Array(skelBuf);
    let firstNonWs = 0;
    if (skelBytes[0] === 0xef && skelBytes[1] === 0xbb && skelBytes[2] === 0xbf) {
      firstNonWs = 3;
    }
    while (firstNonWs < skelBytes.length && skelBytes[firstNonWs]! <= 0x20) {
      firstNonWs++;
    }
    const isJson = skelBytes[firstNonWs] === 0x7b; // '{'
    const skeletonData = isJson
      ? new spine.SkeletonJson(loader).readSkeletonData(new TextDecoder().decode(skelBytes))
      : new spine.SkeletonBinary(loader).readSkeletonData(skelBytes);

    const mesh = new SpineThreeMesh(skeletonData, atlas, textureList, options);
    mesh.playPreferred(["Relax", "Idle", "Default"], true);
    mesh.update(0);
    return mesh;
  }

  getCurrentAnimation(): string | null {
    return this.currentAnimation;
  }

  setAnimation(name: string, loop = true): boolean {
    if (!this.animationNames.includes(name)) return false;
    this.state.setAnimation(0, name, loop);
    this.currentAnimation = name;
    return true;
  }

  playPreferred(candidates: readonly string[], loop = true): string | null {
    for (const candidate of candidates) {
      const exact = this.animationNames.find((n) => n === candidate);
      if (exact) {
        this.setAnimation(exact, loop);
        return exact;
      }
      const ci = this.animationNames.find((n) => n.toLowerCase() === candidate.toLowerCase());
      if (ci) {
        this.setAnimation(ci, loop);
        return ci;
      }
    }
    if (this.animationNames.length > 0) {
      this.setAnimation(this.animationNames[0], loop);
      return this.animationNames[0];
    }
    return null;
  }

  /** Play a one-shot animation (e.g. Interact) and automatically queue a loop afterward. */
  playOnceThen(onceCandidates: readonly string[], fallbackLoop: readonly string[]): string | null {
    const picked = this.playPreferred(onceCandidates, false);
    if (!picked) return null;
    for (const candidate of fallbackLoop) {
      const match = this.animationNames.find(
        (n) => n.toLowerCase() === candidate.toLowerCase()
      );
      if (match) {
        this.state.addAnimation(0, match, true, 0);
        break;
      }
    }
    return picked;
  }

  setFacing(dir: 1 | -1): void {
    this.skeleton.scaleX = dir;
  }

  update(deltaSeconds: number): void {
    if (this.disposed) return;
    this.state.update(deltaSeconds);
    this.state.apply(this.skeleton);
    this.skeleton.updateWorldTransform();
    this.rebuildGeometry();
  }

  // Keep a shared color reference so sleeping actors and newly created batches
  // follow the same light transition without changing Spine vertex colors.
  private environmentTint = new THREE.Color(0xffffff);

  setEnvironmentTint(tint: THREE.Color): void {
    this.environmentTint = tint;
    for (const material of this.materialCache.values()) material.color = tint;
  }

  private getMaterial(texture: THREE.Texture, blendMode: spine.BlendMode): THREE.MeshBasicMaterial {
    const isAdditive = blendMode === spine.BlendMode.Additive;
    const key = `${texture.uuid}_${isAdditive ? "add" : "norm"}`;
    let mat = this.materialCache.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        premultipliedAlpha: false,
        side: THREE.DoubleSide,
        depthWrite: false,
        vertexColors: true,
        blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      mat.color = this.environmentTint;
      this.materialCache.set(key, mat);
    }
    return mat;
  }

  private rebuildGeometry(): void {
    const drawOrder = this.skeleton.drawOrder;
    const batches: DrawBatch[] = [];
    let currentBatch: DrawBatch | null = null;
    const clipper = this.clipper;

    for (let i = 0; i < drawOrder.length; i++) {
      const slot = drawOrder[i];
      if (!slot.bone.active) {
        clipper.clipEndWithSlot(slot);
        continue;
      }
      const attachment = slot.getAttachment();
      if (!attachment) {
        clipper.clipEndWithSlot(slot);
        continue;
      }

      if (attachment instanceof spine.ClippingAttachment) {
        clipper.clipStart(slot, attachment);
        continue;
      }

      let vertices: ArrayLike<number>;
      let vertexCount = 0;
      let uvs: ArrayLike<number>;
      let triangles: ArrayLike<number>;
      let region: spine.TextureAtlasRegion | null = null;
      let attColor: spine.Color;

      if (attachment instanceof spine.RegionAttachment) {
        region = attachment.region as spine.TextureAtlasRegion;
        attachment.computeWorldVertices(slot.bone, this.tempVerts, 0, 2);
        vertices = this.tempVerts;
        vertexCount = 4;
        uvs = attachment.uvs;
        triangles = QUAD_TRIANGLES;
        attColor = attachment.color;
      } else if (attachment instanceof spine.MeshAttachment) {
        region = attachment.region as spine.TextureAtlasRegion;
        const needed = attachment.worldVerticesLength;
        const buf = needed <= this.tempVerts.length ? this.tempVerts : new Float32Array(needed);
        attachment.computeWorldVertices(slot, 0, needed, buf, 0, 2);
        vertices = buf;
        vertexCount = needed >> 1;
        uvs = attachment.uvs;
        triangles = attachment.triangles;
        attColor = attachment.color;
      } else {
        clipper.clipEndWithSlot(slot);
        continue;
      }

      if (!region || !region.page?.texture) {
        clipper.clipEndWithSlot(slot);
        continue;
      }

      const alpha = this.skeleton.color.a * slot.color.a * attColor.a;
      if (alpha <= 0.001) {
        clipper.clipEndWithSlot(slot);
        continue;
      }

      const r = this.skeleton.color.r * slot.color.r * attColor.r;
      const g = this.skeleton.color.g * slot.color.g * attColor.g;
      const b = this.skeleton.color.b * slot.color.b * attColor.b;

      const threeTex = (region.page.texture as ThreeSpineTexture).threeTexture;
      const blendMode = slot.data.blendMode;

      if (
        !currentBatch ||
        currentBatch.texture !== threeTex ||
        currentBatch.blendMode !== blendMode
      ) {
        currentBatch = {
          texture: threeTex,
          blendMode,
          positions: [],
          uvs: [],
          colors: [],
          indices: [],
        };
        batches.push(currentBatch);
      }

      // Micro Z offset per slot prevents Z-fighting between overlapping chibi layers
      const z = i * 0.05;

      if (clipper.isClipping()) {
        clipper.clipTriangles(
          vertices as number[],
          vertexCount * 2,
          triangles as number[],
          triangles.length,
          uvs as number[],
          new spine.Color(r, g, b, alpha),
          new spine.Color(0, 0, 0, 0),
          false
        );
        const clippedVerts = clipper.clippedVertices;
        const clippedTris = clipper.clippedTriangles;
        const baseVertex = currentBatch.positions.length / 3;
        // Stride in Spine 3.8 clippedVertices (twoColor=false): x, y, r, g, b, a, u, v (8 floats)
        for (let v = 0; v < clippedVerts.length; v += 8) {
          currentBatch.positions.push(clippedVerts[v], clippedVerts[v + 1], z);
          currentBatch.colors.push(
            clippedVerts[v + 2],
            clippedVerts[v + 3],
            clippedVerts[v + 4],
            clippedVerts[v + 5]
          );
          currentBatch.uvs.push(clippedVerts[v + 6], clippedVerts[v + 7]);
        }
        for (let t = 0; t < clippedTris.length; t++) {
          currentBatch.indices.push(baseVertex + clippedTris[t]);
        }
      } else {
        const baseVertex = currentBatch.positions.length / 3;
        for (let v = 0; v < vertexCount; v++) {
          const vi = v * 2;
          currentBatch.positions.push(vertices[vi], vertices[vi + 1], z);
          currentBatch.uvs.push(uvs[vi], uvs[vi + 1]);
          currentBatch.colors.push(r, g, b, alpha);
        }
        for (let t = 0; t < triangles.length; t++) {
          currentBatch.indices.push(baseVertex + triangles[t]);
        }
      }

      clipper.clipEndWithSlot(slot);
    }
    clipper.clipEnd();

    // Update or allocate THREE.Mesh instances from pool
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      let mesh = this.meshPool[i];
      if (!mesh) {
        const geom = new THREE.BufferGeometry();
        mesh = new THREE.Mesh(geom, this.getMaterial(batch.texture, batch.blendMode));
        mesh.frustumCulled = false;
        this.meshPool.push(mesh);
        this.add(mesh);
      }

      const geom = mesh.geometry as THREE.BufferGeometry;
      geom.setAttribute("position", new THREE.Float32BufferAttribute(batch.positions, 3));
      geom.setAttribute("uv", new THREE.Float32BufferAttribute(batch.uvs, 2));
      geom.setAttribute("color", new THREE.Float32BufferAttribute(batch.colors, 4));
      geom.setIndex(batch.indices);

      mesh.material = this.getMaterial(batch.texture, batch.blendMode);
      mesh.renderOrder = i;
      mesh.visible = true;
    }

    for (let i = batches.length; i < this.meshPool.length; i++) {
      this.meshPool[i].visible = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const mesh of this.meshPool) {
      mesh.geometry.dispose();
    }
    this.meshPool.length = 0;
    for (const mat of this.materialCache.values()) {
      mat.dispose();
    }
    this.materialCache.clear();
    for (const tex of this.textures) {
      tex.dispose();
    }
    this.atlas.dispose();
  }
}
