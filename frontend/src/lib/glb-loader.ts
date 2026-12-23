import * as THREE from "./three.module.min.js";

export interface LoadedGLB {
  scene: any;
  meshes: any[];
  textures: any[];
  dispose: () => void;
}

export interface LoadGLBOptions {
  /** Clamp roughness floor for handmade matte clay/felt aesthetic (default: 0.84) */
  minRoughness?: number;
  /** Force metallic to 0 for non-metallic clay/felt assets (default: true) */
  matteClay?: boolean;
  /** Enable castShadow & receiveShadow on all loaded meshes (default: true) */
  shadows?: boolean;
}

const COMPONENT_ARRAY: Record<number, any> = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};

const TYPE_SIZE: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

function readAccessor(gltf: any, bin: ArrayBuffer, accessorIndex: number) {
  const acc = gltf.accessors[accessorIndex];
  const bv = gltf.bufferViews[acc.bufferView];
  const Ctor = COMPONENT_ARRAY[acc.componentType];
  const itemSize = TYPE_SIZE[acc.type];
  const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const count = acc.count;
  const stride = bv.byteStride ?? 0;
  const elemBytes = Ctor.BYTES_PER_ELEMENT;

  if (!stride || stride === itemSize * elemBytes) {
    const view = new Ctor(bin, byteOffset, count * itemSize);
    return { array: new Ctor(view), itemSize, normalized: Boolean(acc.normalized) };
  }

  // Interleaved buffer view fallback
  const out = new Ctor(count * itemSize);
  const srcBytes = new Uint8Array(bin);
  const temp = new ArrayBuffer(itemSize * elemBytes);
  const tempBytes = new Uint8Array(temp);
  const tempTyped = new Ctor(temp);
  for (let i = 0; i < count; i++) {
    const start = byteOffset + i * stride;
    tempBytes.set(srcBytes.subarray(start, start + itemSize * elemBytes));
    out.set(tempTyped, i * itemSize);
  }
  return { array: out, itemSize, normalized: Boolean(acc.normalized) };
}

async function decodeImage(gltf: any, bin: ArrayBuffer, imageIndex: number): Promise<HTMLImageElement | ImageBitmap> {
  const imgDef = gltf.images[imageIndex];
  const bv = gltf.bufferViews[imgDef.bufferView];
  const bytes = new Uint8Array(bin, bv.byteOffset ?? 0, bv.byteLength);
  const blob = new Blob([bytes], { type: imgDef.mimeType || "image/png" });
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(blob);
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Lightweight, zero-dependency GLB 2.0 loader for local Three.js r170.
 * Supports EXT_texture_webp, PBR baseColor/metallicRoughness/normal/occlusion textures,
 * node TRS/matrix hierarchy, and matte-clay material tuning.
 */
export async function loadGLB(url: string, options: LoadGLBOptions = {}): Promise<LoadedGLB> {
  const { minRoughness = 0.84, matteClay = true, shadows = true } = options;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch GLB (${res.status}): ${url}`);
  const buffer = await res.arrayBuffer();
  const dv = new DataView(buffer);

  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error("Invalid GLB magic header");

  let offset = 12;
  let gltf: any = null;
  let binBuffer: ArrayBuffer | null = null;
  while (offset < buffer.byteLength) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkType === 0x4e4f534a) {
      const jsonText = new TextDecoder().decode(new Uint8Array(buffer, chunkStart, chunkLen));
      gltf = JSON.parse(jsonText);
    } else if (chunkType === 0x004e4942) {
      binBuffer = buffer.slice(chunkStart, chunkStart + chunkLen);
    }
    offset = chunkStart + chunkLen;
  }

  if (!gltf || !binBuffer) throw new Error("Incomplete GLB chunks");

  const loadedTextures: any[] = [];
  const imageCache = new Map<number, HTMLImageElement | ImageBitmap>();

  async function getTexture(texIndex: number | undefined, isSRGB: boolean) {
    if (texIndex === undefined || !gltf.textures?.[texIndex]) return null;
    const texDef = gltf.textures[texIndex];
    const sourceIndex = texDef.extensions?.EXT_texture_webp?.source ?? texDef.source;
    if (sourceIndex === undefined) return null;

    let img = imageCache.get(sourceIndex);
    if (!img) {
      img = await decodeImage(gltf, binBuffer!, sourceIndex);
      imageCache.set(sourceIndex, img);
    }

    const tex = new THREE.Texture(img);
    tex.flipY = false;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    loadedTextures.push(tex);
    return tex;
  }

  const materials: any[] = [];
  for (const matDef of gltf.materials ?? []) {
    const pbr = matDef.pbrMetallicRoughness ?? {};
    const baseMap = await getTexture(pbr.baseColorTexture?.index, true);
    const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const color = new THREE.Color(factor[0], factor[1], factor[2]);
    const isUnlit = Boolean(matDef.extensions?.KHR_materials_unlit);

    if (isUnlit) {
      // Pure Cycles path-traced baked lightmap material — 1:1 offline render quality at 60fps!
      const unlitMat = new THREE.MeshBasicMaterial({
        name: matDef.name ?? "",
        color,
        map: baseMap,
        side: matDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        transparent: matDef.alphaMode === "BLEND",
        opacity: factor[3] ?? 1,
      });
      materials.push(unlitMat);
      continue;
    }

    const mrMap = await getTexture(pbr.metallicRoughnessTexture?.index, false);
    const normalMap = await getTexture(matDef.normalTexture?.index, false);
    const aoMap = await getTexture(matDef.occlusionTexture?.index, false);

    const isGlass = matDef.alphaMode === "BLEND" && (factor[3] ?? 1) < 0.95;
    const mat = new THREE.MeshStandardMaterial({
      name: matDef.name ?? "",
      color,
      map: baseMap,
      roughnessMap: matteClay && !isGlass ? null : mrMap,
      metalnessMap: matteClay && !isGlass ? null : mrMap,
      normalMap,
      aoMap,
      roughness: isGlass ? (pbr.roughnessFactor ?? 0.22) : matteClay ? Math.max(minRoughness, pbr.roughnessFactor ?? 0.9) : (pbr.roughnessFactor ?? 1),
      metalness: matteClay ? 0 : (pbr.metallicFactor ?? 0),
      side: matDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      transparent: matDef.alphaMode === "BLEND",
      opacity: factor[3] ?? 1,
      depthWrite: !isGlass,
      alphaTest: matDef.alphaMode === "MASK" ? (matDef.alphaCutoff ?? 0.5) : 0,
    });
    if (normalMap && matDef.normalTexture?.scale !== undefined) {
      mat.normalScale?.set(matDef.normalTexture.scale, matDef.normalTexture.scale);
    }
    if (matteClay && !isGlass) {
      mat.emissive = new THREE.Color("#fff5e8");
      mat.emissiveMap = baseMap;
      mat.emissiveIntensity = 0.12;
    }
    materials.push(mat);
  }

  const meshes: any[] = [];

  function buildMeshGroup(meshIndex: number) {
    const meshDef = gltf.meshes[meshIndex];
    const group = new THREE.Group();
    group.name = meshDef.name ?? `mesh_${meshIndex}`;

    for (const prim of meshDef.primitives ?? []) {
      const geo = new THREE.BufferGeometry();
      for (const [attrName, accIdx] of Object.entries<number>(prim.attributes ?? {})) {
        const data = readAccessor(gltf, binBuffer!, accIdx);
        const threeAttr =
          attrName === "POSITION"
            ? "position"
            : attrName === "NORMAL"
              ? "normal"
              : attrName === "TEXCOORD_0"
                ? "uv"
                : attrName === "TEXCOORD_1"
                  ? "uv2"
                  : null;
        if (threeAttr) {
          geo.setAttribute(threeAttr, new THREE.BufferAttribute(data.array, data.itemSize, data.normalized));
        }
      }
      if (prim.indices !== undefined) {
        const idxData = readAccessor(gltf, binBuffer!, prim.indices);
        geo.setIndex(new THREE.BufferAttribute(idxData.array, 1));
      }
      if (!geo.attributes.normal) {
        geo.computeVertexNormals();
      }
      const mat = prim.material !== undefined ? materials[prim.material] : new THREE.MeshStandardMaterial({ roughness: 0.9 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      meshes.push(mesh);
      group.add(mesh);
    }
    return group;
  }

  function buildNode(nodeIndex: number) {
    const nodeDef = gltf.nodes[nodeIndex];
    const group = new THREE.Group();
    group.name = nodeDef.name ?? `node_${nodeIndex}`;

    if (nodeDef.matrix) {
      const m = new THREE.Matrix4().fromArray(nodeDef.matrix);
      group.applyMatrix4(m);
    } else {
      if (nodeDef.translation) group.position.fromArray(nodeDef.translation);
      if (nodeDef.rotation) group.quaternion.fromArray(nodeDef.rotation);
      if (nodeDef.scale) group.scale.fromArray(nodeDef.scale);
    }

    if (nodeDef.mesh !== undefined) {
      group.add(buildMeshGroup(nodeDef.mesh));
    }
    for (const childIdx of nodeDef.children ?? []) {
      group.add(buildNode(childIdx));
    }
    return group;
  }

  const root = new THREE.Group();
  const sceneIdx = gltf.scene ?? 0;
  const sceneDef = gltf.scenes?.[sceneIdx];
  for (const nodeIdx of sceneDef?.nodes ?? []) {
    root.add(buildNode(nodeIdx));
  }

  return {
    scene: root,
    meshes,
    textures: loadedTextures,
    dispose: () => {
      meshes.forEach((m) => {
        m.geometry?.dispose();
        if (Array.isArray(m.material)) m.material.forEach((mm: any) => mm.dispose());
        else m.material?.dispose();
      });
      loadedTextures.forEach((t) => t.dispose());
      imageCache.forEach((img) => {
        if ("close" in img && typeof img.close === "function") img.close();
      });
    },
  };
}
