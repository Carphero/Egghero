import * as THREE from "../lib/three.module.min.js";
import {
  BOOK_SPREADS,
  cutoutUrl,
  EXPANSION_SCENES,
  type ExpansionSceneId,
  type ExpansionSceneMeta,
  type SceneId,
} from "../scenes-catalog";
import type { SketchBuddy } from "./sketchpad";

export type BookInteractId = SceneId | ExpansionSceneId | "egghero" | "buddy";

export interface Book3DCallbacks {
  onSelect: (id: BookInteractId) => void;
  onHover?: (id: BookInteractId | null) => void;
  onSpreadChange?: (spreadIndex: number) => void;
  onHoverTab?: (spreadIndex: number | null) => void;
}

type StandeeOpts = {
  file?: string;
  customTex?: any;
  width: number;
  height: number;
  x: number;
  z: number;
  rotY?: number;
  yOffset?: number;
  interactive?: BookInteractId | null;
  label?: string | null;
  hasEasel?: boolean;
  spreadIndex?: number; // undefined = shared across all spreads
};

type GlowOrb = {
  sprite: any;
  baseScale: number;
  baseOpacity: number;
  phase: number;
  ownerId?: BookInteractId;
  spreadIndex?: number;
};

type FlipAnim = {
  start: number;
  duration: number;
  fromSpread: number;
  toSpread: number;
  dir: 1 | -1;
  swapped: boolean;
};

/**
 * Handcrafted Three.js 3D Papercraft Pop-Up Storybook with Real 3D Page-Flip Physics
 * - 3 chapters / spreads:
 *   Spread 0 (Green tab): 4 playable scenes (Tea Shop, Park, Bus, Service Counter)
 *   Spread 1 (Orange tab): 4 expansion scenes (Convenience Store, Clinic, Barber, Library)
 *   Spread 2 (Yellow tab): 2 expansion scenes (Metro Station, Bakery)
 * - 3-stage pop-up flip: fold down flat -> curved cardstock page sweep across spine -> staggered pop-up spring!
 */
const PAPERCRAFT_BACK_SHADER = (shader: any) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    `#ifdef USE_MAP
      vec4 sampledDiffuseColor = texture2D( map, vMapUv );
      if (sampledDiffuseColor.a < 0.25) discard;
      diffuseColor.rgb = vec3(0.95, 0.90, 0.80);
    #endif`
  );
};
const PAPERCRAFT_BACK_CACHE_KEY = () => "papercraft-back-v1";

export class PapercraftBook3D {
  private canvas: HTMLCanvasElement;
  private labelRoot: HTMLElement;
  private cb: Book3DCallbacks;

  private reduceMotion = false;
  private disposed = false;
  private rafId = 0;
  private currentSpread = 0;
  private selectedScene: BookInteractId | null = null;
  private hoveredId: BookInteractId | null = null;
  private hoveredTab: number | null = null;
  private pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  private eggAnim: { start: number; duration: number; from: any; to: any } | null = null;
  private flipAnim: FlipAnim | null = null;
  private camAnim: {
    start: number;
    duration: number;
    fromPos: any;
    toPos: any;
    fromLook: any;
    toLook: any;
    onDone: () => void;
  } | null = null;

  private renderer: any;
  private scene: any;
  private camera: any;
  private defaultCamPos: any;
  private defaultLookAt: any;
  private currentLookAt: any;
  private worldGroup: any;
  private texLoader: any;
  private texCache = new Map<string, any>();
  private depthMatCache = new Map<any, any>();
  private easelMat: any;
  private raycaster: any;
  private ndc: any;
  private glowTex: any;

  private spreadGroups: any[] = [];
  private spreadStandees: any[][] = [[], [], []];
  private sharedStandees: any[] = [];
  private tabMeshes: { mesh: any; spreadIndex: number; baseX: number }[] = [];
  private shadowDirty = true;
  private pointerRayDirty = false;
  private frameCount = 0;
  private expansionsBuilt = false;
  private preloadTimer = 0;

  private flipSheet: any = null;
  private flipSheetGeo: any = null;
  private flipSheetBaseUV: { u: number; z: number }[] = [];

  private sharedInteractables: any[] = [];
  private spreadInteractables: any[][] = [[], [], []];
  private sceneNodes = new Map<string, { group: any; spreadIndex?: number }>();
  private pinElements = new Map<string, { el: HTMLDivElement; group: any; height: number; spreadIndex?: number }>();
  private glowOrbs: GlowOrb[] = [];
  private eggStandee: any = null;
  private eggHome: any = null;
  private buddyGroup: any = null;
  private buddyFrontMesh: any = null;

  private _onResize!: () => void;
  private _onPointerMove!: (e: PointerEvent) => void;
  private _onClick!: (e: MouseEvent) => void;

  constructor(canvas: HTMLCanvasElement, labelRoot: HTMLElement, callbacks: Book3DCallbacks, reduceMotion = false) {
    this.canvas = canvas;
    this.labelRoot = labelRoot;
    this.cb = callbacks;
    this.reduceMotion = reduceMotion;

    this._initScene();
    this._buildBookBase();
    this._buildFlipSheet();
    this._buildSharedProps();
    this._buildSpread0();
    this._applySpreadVisibility(0);
    // Precompile Spread 0 shaders immediately; build & GPU-warm Spreads 1-2 right after opening frame settles
    try {
      this.renderer.compile(this.scene, this.camera);
    } catch {
      // ignore on headless contexts
    }
    this.preloadTimer = window.setTimeout(() => {
      if (!this.disposed) this._ensureExpansionSpreadsBuilt();
    }, 450);
    this._bindEvents();
    this._startLoop();
  }

  private _makeGlowTexture(innerHex: string, midHex: string) {
    const size = 128;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    if (ctx) {
      const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      grad.addColorStop(0, innerHex);
      grad.addColorStop(0.38, midHex);
      grad.addColorStop(1, "rgba(255, 196, 100, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private _makePaperSheetTexture() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 640;
    const ctx = c.getContext("2d");
    if (ctx) {
      // Warm cream watercolor cardstock gradient (slightly deeper near spine)
      const grad = ctx.createLinearGradient(0, 0, 512, 0);
      grad.addColorStop(0, "#e5d3b0");
      grad.addColorStop(0.14, "#f4e8cd");
      grad.addColorStop(0.85, "#f7eed8");
      grad.addColorStop(1, "#eadab9");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 640);

      // Soft botanical watercolor speckles & gentle dotted storybook border
      ctx.strokeStyle = "rgba(84, 98, 126, 0.22)";
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 9]);
      ctx.strokeRect(28, 30, 454, 580);
      ctx.setLineDash([]);

      for (let i = 0; i < 160; i++) {
        ctx.fillStyle = i % 2 === 0 ? "rgba(180, 150, 102, 0.08)" : "rgba(255, 252, 240, 0.16)";
        ctx.beginPath();
        ctx.arc(Math.random() * 512, Math.random() * 640, 2 + Math.random() * 16, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Generates a charming hand-painted papercraft kiosk standee texture for expansion scenes
   * until the user drops in their final GPT-generated WebP cutout.
   */
  private _makeExpansionStandeeTexture(meta: ExpansionSceneMeta) {
    const w = 512;
    const h = 440;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, w, h);

      // 1. Cream cardstock die-cut outer silhouette
      ctx.save();
      ctx.fillStyle = "#faf1de";
      ctx.strokeStyle = "#3c4a6b";
      ctx.lineWidth = 6;
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(48, 424);
      ctx.lineTo(48, 185);
      ctx.lineTo(30, 185);
      ctx.lineTo(256, 44);
      ctx.lineTo(482, 185);
      ctx.lineTo(464, 185);
      ctx.lineTo(464, 424);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 2. Warm cream facade body
      ctx.fillStyle = "#f4e6ca";
      ctx.fillRect(68, 182, 376, 236);

      // 3. Pastel roof triangle
      ctx.fillStyle = meta.roofColor;
      ctx.beginPath();
      ctx.moveTo(44, 184);
      ctx.lineTo(256, 56);
      ctx.lineTo(468, 184);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 4. Scalloped striped awning
      const stripeCount = 8;
      const awX = 64;
      const awW = 384;
      const sw = awW / stripeCount;
      for (let i = 0; i < stripeCount; i++) {
        ctx.fillStyle = i % 2 === 0 ? meta.accent : "#fbf3e2";
        ctx.beginPath();
        ctx.rect(awX + i * sw, 182, sw, 46);
        ctx.arc(awX + i * sw + sw / 2, 228, sw / 2, 0, Math.PI);
        ctx.fill();
        ctx.strokeStyle = "#3c4a6b";
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }

      // 5. Warm glowing window (left-center)
      const winGrad = ctx.createRadialGradient(184, 304, 10, 184, 304, 90);
      winGrad.addColorStop(0, "#fff8d6");
      winGrad.addColorStop(0.6, "#ffd88a");
      winGrad.addColorStop(1, "#e8ad5a");
      ctx.fillStyle = winGrad;
      ctx.strokeStyle = "#3c4a6b";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.roundRect(102, 256, 164, 114, [18, 18, 8, 8]);
      ctx.fill();
      ctx.stroke();
      // Window mullions
      ctx.beginPath();
      ctx.moveTo(184, 256);
      ctx.lineTo(184, 370);
      ctx.moveTo(102, 314);
      ctx.lineTo(266, 314);
      ctx.stroke();

      // 6. Cozy arched wooden door (right)
      ctx.fillStyle = "#c98b54";
      ctx.beginPath();
      ctx.roundRect(302, 268, 106, 150, [52, 52, 4, 4]);
      ctx.fill();
      ctx.stroke();
      // Door window & handle
      ctx.fillStyle = "#ffebb0";
      ctx.beginPath();
      ctx.arc(355, 318, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#3c4a6b";
      ctx.beginPath();
      ctx.arc(322, 354, 5, 0, Math.PI * 2);
      ctx.fill();

      // 7. Cute round roof emblem medallion
      ctx.fillStyle = "#fff8e8";
      ctx.strokeStyle = "#3c4a6b";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(256, 128, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = "38px 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#3c4a6b";
      ctx.fillText(meta.icon, 256, 130);

      // 8. Soft watercolor paper speckles
      for (let i = 0; i < 60; i++) {
        ctx.fillStyle = "rgba(120, 92, 56, 0.06)";
        ctx.beginPath();
        ctx.arc(72 + Math.random() * 368, 188 + Math.random() * 224, 2 + Math.random() * 8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  private _addGlowOrb(
    x: number,
    y: number,
    z: number,
    scale: number,
    opacity: number,
    phase = 0,
    ownerId?: BookInteractId,
    spreadIndex?: number
  ) {
    const mat = new THREE.SpriteMaterial({
      map: this.glowTex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.set(scale, scale, 1);
    const parent = spreadIndex !== undefined ? this.spreadGroups[spreadIndex] : this.worldGroup;
    parent.add(sprite);
    this.glowOrbs.push({ sprite, baseScale: scale, baseOpacity: opacity, phase, ownerId, spreadIndex });
  }

  private _addSpreadLight(_spreadIndex: number, _color: number, _intensity: number, _dist: number, _x: number, _y: number, _z: number) {
    // Consolidated into stage lights + additive lantern GlowOrb sprites to halve PBR fragment light-loop cost.
  }

  private _pageSurfaceY(x: number) {
    const ax = Math.min(1, Math.abs(x) / 5.025);
    const arch = Math.sin(ax * Math.PI) * 0.14 - (1 - Math.min(1, ax * 4)) * 0.06;
    return 0.08 + arch;
  }

  private _initScene() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect?.width || window.innerWidth));
    const h = Math.max(320, Math.round(rect?.height || window.innerHeight));

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 80);
    this.defaultCamPos = new THREE.Vector3(0, 6.85, 11.45);
    this.defaultLookAt = new THREE.Vector3(0, 1.12, -0.25);
    this.currentLookAt = this.defaultLookAt.clone();
    this.camera.position.copy(this.defaultCamPos);
    this.camera.lookAt(this.currentLookAt);

    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    // Cinematic warm night-reading studio lighting anchored to tabletop stage (zero shadow churn on parallax tilt)
    const hemi = new THREE.HemisphereLight(0xffe9c8, 0x3f291c, 0.58);
    this.scene.add(hemi);

    const ambient = new THREE.AmbientLight(0xffead2, 0.18);
    this.scene.add(ambient);

    const heroSpot = new THREE.SpotLight(0xffe3b0, 52, 28, Math.PI * 0.35, 0.78, 1.35);
    heroSpot.position.set(0, 9.8, 3.8);
    heroSpot.target.position.set(0, 0.25, 0.35);
    this.worldGroup.add(heroSpot);
    this.worldGroup.add(heroSpot.target);

    const sun = new THREE.DirectionalLight(0xffe1b0, 1.12);
    sun.position.set(-6.2, 10.6, 5.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 28;
    const d = 8.5;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.024;
    this.worldGroup.add(sun);

    const rim = new THREE.DirectionalLight(0xa4beff, 0.34);
    rim.position.set(6.8, 5.2, -5.8);
    this.worldGroup.add(rim);

    const spineGlow = new THREE.PointLight(0xffb45c, 2.5, 8.0, 1.5);
    spineGlow.position.set(0, 0.42, 4.1);
    this.worldGroup.add(spineGlow);

    // Create 3 chapter spread groups
    for (let i = 0; i < BOOK_SPREADS.length; i++) {
      const g = new THREE.Group();
      this.worldGroup.add(g);
      this.spreadGroups.push(g);
    }

    this.texLoader = new THREE.TextureLoader();
    this.easelMat = new THREE.MeshStandardMaterial({
      color: 0xe3cfab,
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.glowTex = this._makeGlowTexture("rgba(255, 232, 168, 0.95)", "rgba(255, 178, 78, 0.38)");
  }

  private _loadTex(url: string) {
    const cached = this.texCache.get(url);
    if (cached) return cached;
    const tex = this.texLoader.load(url, (loaded: any) => {
      if (this.disposed) return;
      try {
        this.renderer.initTexture(loaded);
      } catch {
        // ignore if context unavailable
      }
      this.shadowDirty = true;
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    this.texCache.set(url, tex);
    return tex;
  }

  private _buildBookBase() {
    const coverMat = new THREE.MeshStandardMaterial({
      color: 0xb65936,
      roughness: 0.84,
      metalness: 0.04,
    });
    const leftCover = new THREE.Mesh(new THREE.BoxGeometry(5.38, 0.14, 6.95), coverMat);
    leftCover.position.set(-2.67, -0.17, 0);
    leftCover.rotation.z = -0.022;
    leftCover.castShadow = true;
    leftCover.receiveShadow = true;
    this.worldGroup.add(leftCover);

    const rightCover = new THREE.Mesh(new THREE.BoxGeometry(5.38, 0.14, 6.95), coverMat);
    rightCover.position.set(2.67, -0.17, 0);
    rightCover.rotation.z = 0.022;
    rightCover.castShadow = true;
    rightCover.receiveShadow = true;
    this.worldGroup.add(rightCover);

    const spine = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.15, 6.96),
      new THREE.MeshStandardMaterial({ color: 0x944427, roughness: 0.88 })
    );
    spine.position.set(0, -0.18, 0);
    spine.castShadow = true;
    this.worldGroup.add(spine);

    const stackMat = new THREE.MeshStandardMaterial({ color: 0xeedcb9, roughness: 0.94 });
    const stackL = new THREE.Mesh(new THREE.BoxGeometry(5.05, 0.22, 6.55), stackMat);
    stackL.position.set(-2.54, -0.04, 0);
    stackL.rotation.z = -0.022;
    stackL.castShadow = true;
    stackL.receiveShadow = true;
    this.worldGroup.add(stackL);

    const stackR = new THREE.Mesh(new THREE.BoxGeometry(5.05, 0.22, 6.55), stackMat);
    stackR.position.set(2.54, -0.04, 0);
    stackR.rotation.z = 0.022;
    stackR.castShadow = true;
    stackR.receiveShadow = true;
    this.worldGroup.add(stackR);

    const pageGeo = new THREE.PlaneGeometry(10.05, 6.52, 48, 12);
    const pos = pageGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const ax = Math.abs(x) / 5.025;
      const arch = Math.sin(ax * Math.PI) * 0.14 - (1 - Math.min(1, ax * 4)) * 0.06;
      pos.setZ(i, arch);
    }
    pageGeo.computeVertexNormals();

    const groundTex = this._loadTex(cutoutUrl("ground-plaza.webp"));
    const pageMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    pageMat.onBeforeCompile = (shader: any) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        #ifdef USE_MAP
          vec2 pUv = vMapUv - vec2(0.5, 0.48);
          float edgeDist = length(pUv * vec2(1.45, 1.55));
          float centerGlow = 1.0 + 0.08 * exp(-edgeDist * edgeDist * 3.2);
          float cornerShade = mix(1.0, 0.76, smoothstep(0.32, 1.05, edgeDist));
          float spineCrease = 1.0 - 0.08 * exp(-pow(abs(vMapUv.x - 0.5) * 42.0, 2.0));
          diffuseColor.rgb *= vec3(1.03, 1.0, 0.94) * centerGlow * cornerShade * spineCrease;
        #endif`
      );
    };

    const pageMesh = new THREE.Mesh(pageGeo, pageMat);
    pageMesh.rotation.x = -Math.PI / 2;
    pageMesh.position.y = 0.08;
    pageMesh.receiveShadow = true;
    this.worldGroup.add(pageMesh);

    const creaseMat = new THREE.MeshBasicMaterial({ color: 0x7b5f3d, transparent: true, opacity: 0.25 });
    const crease = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 6.5), creaseMat);
    crease.rotation.x = -Math.PI / 2;
    crease.position.set(0, 0.095, 0);
    this.worldGroup.add(crease);

    // 3 Interactive right-edge colored cardstock chapter tabs (Green=Spread 0, Orange=Spread 1, Yellow=Spread 2)
    const tabSpecs = [
      { spreadIndex: 0, color: 0x769469, z: -1.35 },
      { spreadIndex: 1, color: 0xd97d3b, z: -0.15 },
      { spreadIndex: 2, color: 0xebb544, z: 1.05 },
    ];
    tabSpecs.forEach((tab) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.62, 0.06, 0.96),
        new THREE.MeshStandardMaterial({ color: tab.color, roughness: 0.85 })
      );
      const baseX = 5.24;
      mesh.position.set(baseX, 0.03, tab.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { tabSpread: tab.spreadIndex };
      this.worldGroup.add(mesh);
      this.sharedInteractables.push(mesh);
      this.tabMeshes.push({ mesh, spreadIndex: tab.spreadIndex, baseX });
    });
  }

  /**
   * Builds the real subdivided 3D curling cardstock sheet that sweeps across the spine during page flips.
   */
  private _buildFlipSheet() {
    const geo = new THREE.PlaneGeometry(4.92, 6.42, 24, 4);
    const pos = geo.attributes.position;
    this.flipSheetBaseUV = [];
    for (let i = 0; i < pos.count; i++) {
      const u = (pos.getX(i) + 2.46) / 4.92; // 0 at spine -> 1 at outer page edge
      const z = -pos.getY(i); // map plane Y to book Z
      this.flipSheetBaseUV.push({ u, z });
    }
    const mat = new THREE.MeshStandardMaterial({
      map: this._makePaperSheetTexture(),
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const sheet = new THREE.Mesh(geo, mat);
    sheet.visible = false;
    sheet.castShadow = true;
    sheet.receiveShadow = true;
    this.worldGroup.add(sheet);
    this.flipSheet = sheet;
    this.flipSheetGeo = geo;
  }

  /**
   * Deforms the 3D turning sheet cleanly ABOVE the arched book page & folded standees (zero clipping!),
   * computing analytical vertex normals directly without per-frame computeVertexNormals() overhead.
   */
  private _updateFlipSheet(turnT: number, dir: 1 | -1) {
    if (!this.flipSheet || !this.flipSheetGeo) return;
    const ease = turnT < 0.5 ? 4 * turnT * turnT * turnT : 1 - Math.pow(-2 * turnT + 2, 3) / 2;
    const baseAngle = dir === 1 ? ease * Math.PI : (1 - ease) * Math.PI;
    const curlWave = Math.sin(turnT * Math.PI);
    const pos = this.flipSheetGeo.attributes.position;
    const norm = this.flipSheetGeo.attributes.normal;
    const pageW = 4.92;

    for (let i = 0; i < pos.count; i++) {
      const { u, z } = this.flipSheetBaseUV[i];
      const r = u * pageW;
      const lag = -dir * curlWave * 0.46 * u * u;
      const angle = Math.max(0.018, Math.min(Math.PI - 0.018, baseAngle + lag));
      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      const wx = r * cosA;
      const billow = Math.sin(u * Math.PI) * (0.12 + 0.15 * curlWave);
      // Follow exact arched book contour + clearance margin so the sheet never clips pageMesh or folded cutouts
      const wy = this._pageSurfaceY(wx) + 0.062 + (r + billow) * sinA;
      pos.setXYZ(i, wx, wy, z);
      norm.setXYZ(i, -sinA, cosA, 0);
    }
    pos.needsUpdate = true;
    norm.needsUpdate = true;
  }

  /**
   * Folds/unfolds a pop-up standee (fp: 0 = upright, 1 = folded flat onto arched paper)
   * while flattening its rear cardboard easel so zero triangles ever poke above the page or below the cover.
   */
  private _setStandeeFold(group: any, fp: number) {
    const ud = group?.userData;
    if (!ud) return;
    const clamped = Math.max(-0.055, Math.min(1, fp));
    const posFold = Math.max(0, clamped);
    group.rotation.x = ud.foldDir * clamped * (Math.PI * 0.494);
    if (posFold > 0.0005) {
      group.position.y = ud.baseY + (ud.foldedY - ud.baseY) * posFold;
    } else if (this.hoveredId !== ud.interactive && this.selectedScene !== ud.interactive) {
      group.position.y = ud.baseY;
    }
    if (ud.easel) {
      const open = 1 - posFold;
      ud.easel.rotation.x = 0.52 * open;
      ud.easel.position.z = -ud.height * 0.14 * open;
      ud.easel.visible = open > 0.05;
    }
    if (ud.back) {
      ud.back.position.z = -0.045 * (1 - posFold * 0.88);
    }
  }

  private _createStandee(opts: StandeeOpts) {
    const {
      file,
      customTex,
      width,
      height,
      x,
      z,
      rotY = 0,
      yOffset = 0.14,
      interactive = null,
      label = null,
      hasEasel = true,
      spreadIndex,
    } = opts;

    const group = new THREE.Group();
    // YXZ order guarantees X-axis fold hinges strictly flat onto the XZ page plane regardless of rotY angle!
    group.rotation.order = "YXZ";
    group.position.set(x, yOffset, z);
    group.rotation.y = rotY;

    const tex = customTex ?? this._loadTex(cutoutUrl(file!));
    const geo = new THREE.PlaneGeometry(width, height);
    const frontMat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.25,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
    });
    const front = new THREE.Mesh(geo, frontMat);
    front.position.y = height / 2;
    front.castShadow = true;
    front.receiveShadow = true;
    let depthMat = this.depthMatCache.get(tex);
    if (!depthMat) {
      depthMat = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: tex,
        alphaTest: 0.25,
      });
      this.depthMatCache.set(tex, depthMat);
    }
    front.customDepthMaterial = depthMat;
    group.add(front);

    const backMat = new THREE.MeshStandardMaterial({
      color: 0xf4e8ce,
      map: tex,
      alphaTest: 0.25,
      side: THREE.DoubleSide,
      roughness: 0.96,
    });
    backMat.onBeforeCompile = PAPERCRAFT_BACK_SHADER;
    backMat.customProgramCacheKey = PAPERCRAFT_BACK_CACHE_KEY;
    const back = new THREE.Mesh(geo, backMat);
    back.position.set(0, height / 2, -0.045);
    group.add(back);

    let easel: any = null;
    if (hasEasel) {
      easel = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.24, height * 0.34), this.easelMat);
      easel.position.set(0, height * 0.15, -height * 0.14);
      easel.rotation.x = 0.52;
      easel.castShadow = true;
      group.add(easel);
    }

    // Back-row standees fold forward (+1) toward center; front/mid standees fold backward (-1) toward center
    const foldDir = z < -0.35 ? 1 : -1;
    const foldedY = this._pageSurfaceY(x) + 0.018;
    group.userData = {
      baseY: yOffset,
      foldedY,
      foldDir,
      easel,
      back,
      height,
      width,
      interactive,
      frontMat,
      spreadIndex,
    };

    if (interactive) {
      front.userData = { interactive, spreadIndex };
      if (spreadIndex !== undefined) {
        this.spreadInteractables[spreadIndex].push(front);
      } else {
        this.sharedInteractables.push(front);
      }
      this.sceneNodes.set(interactive, { group, spreadIndex });
      if (label) {
        this._attachHoverTag(interactive, label, group, height, spreadIndex);
      }
    }

    if (spreadIndex !== undefined) {
      this.spreadGroups[spreadIndex].add(group);
      this.spreadStandees[spreadIndex].push(group);
    } else {
      this.worldGroup.add(group);
      this.sharedStandees.push(group);
    }
    return group;
  }

  private _attachHoverTag(
    id: BookInteractId,
    label: string,
    group: any,
    height: number,
    spreadIndex?: number
  ) {
    const existing = this.pinElements.get(id);
    if (existing) {
      existing.el.remove();
      this.pinElements.delete(id);
    }
    const tag = document.createElement("div");
    tag.className = "book3d-hover-tag" + (id === "egghero" ? " is-egg" : "");
    tag.setAttribute("aria-hidden", "true");
    tag.innerHTML = `<span class="hover-star" aria-hidden="true">✦</span><span>${label}</span>`;
    this.labelRoot.appendChild(tag);
    this.pinElements.set(id, { el: tag, group, height, spreadIndex });
  }

  private _buildSharedProps() {
    // Background archway & framing foliage stay consistent as the storybook stage frame
    this._createStandee({ file: "prop-arch.webp", width: 2.35, height: 1.98, x: 0, z: -2.18, hasEasel: false });
    const starGlow = new THREE.PointLight(0xffcb57, 2.8, 5.2, 1.5);
    starGlow.position.set(0, 1.45, -1.78);
    this.worldGroup.add(starGlow);
    this._addGlowOrb(0, 1.48, -2.02, 1.35, 0.34, 0.0);
    this._addGlowOrb(-0.34, 1.32, -2.02, 0.78, 0.24, 1.4);
    this._addGlowOrb(0.34, 1.32, -2.02, 0.78, 0.24, 2.8);

    this._createStandee({ file: "prop-tree.webp", width: 1.55, height: 1.84, x: -4.15, z: -2.1, rotY: 0.18 });
    this._createStandee({ file: "prop-tree.webp", width: 1.45, height: 1.72, x: 4.15, z: -2.05, rotY: -0.2 });
    this._createStandee({ file: "prop-bush.webp", width: 1.15, height: 0.81, x: -4.08, z: 2.46, rotY: 0.12 });
    this._createStandee({ file: "prop-bush.webp", width: 1.12, height: 0.79, x: 4.08, z: 2.44, rotY: -0.14 });

    // Shy black kitten peeking from the front-right side of the star archway!
    this._createStandee({ file: "pet-kitten-v2.webp", width: 0.61, height: 0.78, x: 0.98, z: -1.68, rotY: -0.2 });
    this._createStandee({ file: "flora-mushrooms.webp", width: 0.48, height: 0.37, x: 1.44, z: -1.82, rotY: -0.12 });

    // Welcoming head-tilting cream puppy near the front stepping-stone path!
    this._createStandee({ file: "pet-puppy-v2.webp", width: 0.62, height: 0.87, x: -1.14, z: 2.38, rotY: 0.16 });

    // Rich, balanced foreground & edge flora filling the front grass margins without blocking paths or doors
    this._createStandee({ file: "flora-yellow-flowers.webp", width: 0.74, height: 0.48, x: -2.98, z: 2.74, rotY: 0.15 });
    this._createStandee({ file: "flora-mushrooms.webp", width: 0.58, height: 0.45, x: -2.02, z: 2.86, rotY: 0.12 });
    this._createStandee({ file: "flora-blue-flowers.webp", width: 0.64, height: 0.5, x: 1.02, z: 2.84, rotY: -0.12 });
    this._createStandee({ file: "flora-yellow-flowers.webp", width: 0.7, height: 0.46, x: 2.98, z: 2.74, rotY: -0.15 });
    this._createStandee({ file: "flora-blue-flowers.webp", width: 0.54, height: 0.42, x: -4.22, z: -0.35, rotY: 0.22 });
    this._createStandee({ file: "flora-mushrooms.webp", width: 0.54, height: 0.42, x: 4.2, z: -0.38, rotY: -0.22 });

    // Center Protagonist: EggHero accompanies every chapter
    this.eggStandee = this._createStandee({
      file: "egghero-standee.webp",
      width: 1.22,
      height: 1.08,
      x: 0,
      z: 0.55,
      rotY: 0,
      interactive: "egghero",
      label: "蛋蛋 EggHero",
    });
    this.eggHome = new THREE.Vector3(0, 0.14, 0.55);
    this._addGlowOrb(0, 0.72, 0.72, 1.2, 0.12, 2.6, "egghero");

    const eggLight = new THREE.PointLight(0xffe7ba, 1.8, 4.4, 1.6);
    eggLight.position.set(0, 1.25, 1.1);
    this.worldGroup.add(eggLight);
  }

  /** Spread 0 (Green Tab): 4 Playable Hero Scenes */
  private _buildSpread0() {
    this._createStandee({
      file: "tea-kiosk.webp",
      width: 2.1,
      height: 1.86,
      x: -3.02,
      z: 1.02,
      rotY: 0.26,
      interactive: "tea-shop",
      label: "纸艺奶茶店",
      spreadIndex: 0,
    });
    this._createStandee({ file: "book-extra-02.webp", width: 0.76, height: 0.47, x: -2.02, z: 1.82, rotY: 0.22, spreadIndex: 0 });
    this._addSpreadLight(0, 0xffb85c, 3.2, 4.8, -2.72, 1.05, 1.42);
    this._addGlowOrb(-2.95, 0.96, 1.24, 1.55, 0.3, 0.7, "tea-shop", 0);

    this._createStandee({
      file: "park-gate.webp",
      width: 2.02,
      height: 1.55,
      x: -2.28,
      z: -1.55,
      rotY: 0.2,
      interactive: "park-restroom",
      label: "公园 · 问洗手间",
      spreadIndex: 0,
    });
    this._addGlowOrb(-2.28, 0.88, -1.32, 1.25, 0.14, 1.1, "park-restroom", 0);

    this._createStandee({
      file: "bus-stop.webp",
      width: 2.0,
      height: 1.52,
      x: 2.28,
      z: -1.52,
      rotY: -0.2,
      interactive: "bus-route",
      label: "公交站 · 问路",
      spreadIndex: 0,
    });
    this._addGlowOrb(2.28, 0.88, -1.3, 1.25, 0.14, 1.8, "bus-route", 0);

    this._createStandee({
      file: "library-cottage.webp",
      width: 2.04,
      height: 1.75,
      x: 3.04,
      z: 1.0,
      rotY: -0.26,
      interactive: "service-counter",
      label: "社区办事窗口",
      spreadIndex: 0,
    });
    this._addSpreadLight(0, 0xffb454, 3.4, 5.0, 2.68, 0.98, 1.38);
    this._addGlowOrb(3.12, 0.86, 1.22, 1.65, 0.34, 2.1, "service-counter", 0);

    this._createStandee({ file: "prop-sunflower.webp", width: 0.64, height: 1.0, x: 1.46, z: 1.98, rotY: -0.14, spreadIndex: 0 });
    this._createStandee({ file: "prop-mailbox.webp", width: 0.54, height: 0.84, x: 2.12, z: 2.16, rotY: -0.22, spreadIndex: 0 });
    this._createStandee({ file: "flora-bench.webp", width: 0.92, height: 0.58, x: 1.96, z: 2.86, rotY: -0.1, spreadIndex: 0 });
  }

  /** Spread 1 (Orange Tab): 4 Expansion City Exploration Scenes (Real Cutouts!) */
  private _buildSpread1() {
    const slots: { id: ExpansionSceneId; x: number; z: number; rotY: number; w: number; h: number }[] = [
      { id: "convenience-store", x: -3.05, z: 1.04, rotY: 0.25, w: 1.92, h: 1.88 },
      { id: "clinic-desk", x: -2.26, z: -1.56, rotY: 0.18, w: 1.8, h: 1.76 },
      { id: "barber-shop", x: 2.26, z: -1.54, rotY: -0.18, w: 1.8, h: 1.78 },
      { id: "library-desk", x: 3.06, z: 1.02, rotY: -0.25, w: 1.98, h: 1.84 },
    ];
    slots.forEach((slot, idx) => {
      const meta = EXPANSION_SCENES[slot.id];
      this._createStandee({
        file: meta.cutoutFile,
        customTex: meta.cutoutFile ? undefined : this._makeExpansionStandeeTexture(meta),
        width: slot.w,
        height: slot.h,
        x: slot.x,
        z: slot.z,
        rotY: slot.rotY,
        interactive: slot.id,
        label: meta.title,
        spreadIndex: 1,
      });
      this._addSpreadLight(1, 0xffbc68, 2.6, 4.6, slot.x * 0.9, 0.96, slot.z + 0.35);
      this._addGlowOrb(slot.x, 0.88, slot.z + 0.22, 1.48, 0.26, idx * 0.9, slot.id, 1);
    });
    this._createStandee({ file: "book-extra-02.webp", width: 0.72, height: 0.45, x: -2.02, z: 2.02, rotY: 0.16, spreadIndex: 1 });
    this._createStandee({ file: "flora-bench.webp", width: 0.98, height: 0.62, x: 1.9, z: 2.38, rotY: -0.14, spreadIndex: 1 });
    this._createStandee({ file: "prop-sunflower.webp", width: 0.58, height: 0.92, x: 1.24, z: 1.94, rotY: -0.12, spreadIndex: 1 });
  }

  /** Spread 2 (Yellow Tab): 2 Expansion Transit & Bakery Scenes (Real Cutouts!) */
  private _buildSpread2() {
    const slots: { id: ExpansionSceneId; x: number; z: number; rotY: number; w: number; h: number }[] = [
      { id: "metro-station", x: -2.62, z: 0.12, rotY: 0.2, w: 2.2, h: 2.06 },
      { id: "bakery-cafe", x: 2.62, z: 0.12, rotY: -0.2, w: 2.08, h: 2.07 },
    ];
    slots.forEach((slot, idx) => {
      const meta = EXPANSION_SCENES[slot.id];
      this._createStandee({
        file: meta.cutoutFile,
        customTex: meta.cutoutFile ? undefined : this._makeExpansionStandeeTexture(meta),
        width: slot.w,
        height: slot.h,
        x: slot.x,
        z: slot.z,
        rotY: slot.rotY,
        interactive: slot.id,
        label: meta.title,
        spreadIndex: 2,
      });
      this._addSpreadLight(2, 0xffbe6a, 2.8, 4.8, slot.x * 0.92, 1.0, slot.z + 0.42);
      this._addGlowOrb(slot.x, 0.92, slot.z + 0.24, 1.6, 0.28, idx * 1.3, slot.id, 2);
    });
    this._createStandee({ file: "flora-bench.webp", width: 1.02, height: 0.64, x: -2.18, z: 1.96, rotY: 0.15, spreadIndex: 2 });
    this._createStandee({ file: "prop-sunflower.webp", width: 0.6, height: 0.95, x: 1.56, z: 2.02, rotY: -0.14, spreadIndex: 2 });
    this._createStandee({ file: "prop-mailbox.webp", width: 0.54, height: 0.84, x: 2.24, z: 2.18, rotY: -0.18, spreadIndex: 2 });
    this._createStandee({ file: "flora-yellow-flowers.webp", width: 0.68, height: 0.44, x: -2.45, z: -1.72, rotY: 0.14, spreadIndex: 2 });
    this._createStandee({ file: "flora-blue-flowers.webp", width: 0.64, height: 0.5, x: 2.45, z: -1.68, rotY: -0.14, spreadIndex: 2 });
  }

  private _ensureExpansionSpreadsBuilt() {
    if (this.expansionsBuilt || this.disposed) return;
    this.expansionsBuilt = true;
    this._buildSpread1();
    this._buildSpread2();
    for (let idx = 1; idx < this.spreadGroups.length; idx++) {
      this.spreadGroups[idx].visible = idx === this.currentSpread;
      for (const st of this.spreadStandees[idx]) {
        this._setStandeeFold(st, idx === this.currentSpread ? 0 : 1);
      }
    }
    this._precompileAllSpreads();
    this.spreadGroups.forEach((g, idx) => {
      g.visible = idx === this.currentSpread;
    });
  }

  private _precompileAllSpreads() {
    try {
      for (const g of this.spreadGroups) g.visible = true;
      if (this.flipSheet) this.flipSheet.visible = true;
      this.renderer.compile(this.scene, this.camera);
      if (this.flipSheet) this.flipSheet.visible = false;
    } catch {
      // ignore shader precompile warning on headless contexts
    }
  }

  private _applySpreadVisibility(activeIdx: number) {
    this.spreadGroups.forEach((g, idx) => {
      g.visible = idx === activeIdx;
      const standees = this.spreadStandees[idx];
      for (const st of standees) {
        this._setStandeeFold(st, idx === activeIdx ? 0 : 1);
      }
    });
    for (const st of this.sharedStandees) {
      this._setStandeeFold(st, 0);
    }
    if (this.buddyGroup) {
      this._setStandeeFold(this.buddyGroup, 0);
    }
    this.shadowDirty = true;
  }

  /**
   * Triggers a real 3-stage zero-clipping 3D pop-up book page flip to `targetSpread`.
   */
  flipToSpread(targetSpread: number) {
    this._ensureExpansionSpreadsBuilt();
    const clamped = Math.max(0, Math.min(BOOK_SPREADS.length - 1, targetSpread));
    if (clamped === this.currentSpread || this.flipAnim || this.camAnim) return;

    this.selectedScene = null;
    if (this.hoveredId) {
      this.hoveredId = null;
      this.cb.onHover?.(null);
    }

    if (this.reduceMotion) {
      this.currentSpread = clamped;
      this._applySpreadVisibility(clamped);
      this.cb.onSpreadChange?.(clamped);
      return;
    }

    const dir: 1 | -1 = clamped > this.currentSpread ? 1 : -1;
    for (const st of this.spreadStandees[clamped]) {
      this._setStandeeFold(st, 1);
    }

    this.flipAnim = {
      start: performance.now(),
      duration: 960,
      fromSpread: this.currentSpread,
      toSpread: clamped,
      dir,
      swapped: false,
    };
    this.shadowDirty = true;
    this.cb.onSpreadChange?.(clamped);
  }

  getCurrentSpread() {
    return this.currentSpread;
  }

  setUserBuddy(buddy?: SketchBuddy) {
    if (this.buddyGroup) {
      this.worldGroup.remove(this.buddyGroup);
      if (this.buddyFrontMesh) {
        this.sharedInteractables = this.sharedInteractables.filter((m) => m !== this.buddyFrontMesh);
        this.buddyFrontMesh = null;
      }
      this.sceneNodes.delete("buddy");
      const oldPin = this.pinElements.get("buddy");
      if (oldPin) {
        oldPin.el.remove();
        this.pinElements.delete("buddy");
      }
      this.buddyGroup = null;
    }

    if (!buddy?.imageDataUrl) return;

    const group = new THREE.Group();
    group.rotation.order = "YXZ";
    const width = 1.06;
    const height = 1.06;
    group.position.set(-1.12, 0.14, 1.52);
    group.rotation.y = 0.14;

    const tex = this._loadTex(buddy.imageDataUrl);
    const geo = new THREE.PlaneGeometry(width, height);
    const frontMat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.15,
      transparent: true,
      side: THREE.DoubleSide,
      roughness: 0.88,
    });
    const front = new THREE.Mesh(geo, frontMat);
    front.position.y = height / 2;
    front.castShadow = true;
    front.receiveShadow = true;
    front.userData = { interactive: "buddy" as BookInteractId };
    group.add(front);

    const easel = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.36), this.easelMat);
    easel.position.set(0, 0.18, -0.15);
    easel.rotation.x = 0.52;
    group.add(easel);

    group.userData = {
      baseY: 0.14,
      foldedY: this._pageSurfaceY(-1.12) + 0.018,
      foldDir: -1,
      easel,
      height,
      width,
      interactive: "buddy",
    };
    this.worldGroup.add(group);
    this.buddyGroup = group;
    this.buddyFrontMesh = front;
    this.sharedInteractables.push(front);
    this.sceneNodes.set("buddy", { group });
    this._attachHoverTag("buddy", `✨ ${buddy.name}`, group, height * 0.95);
    this.shadowDirty = true;
  }

  private _activeInteractables() {
    return [...this.spreadInteractables[this.currentSpread], ...this.sharedInteractables];
  }

  private _bindEvents() {
    this._onResize = () => {
      if (this.disposed) return;
      const rect = this.canvas.parentElement?.getBoundingClientRect();
      const w = Math.max(320, Math.round(rect?.width || window.innerWidth));
      const h = Math.max(320, Math.round(rect?.height || window.innerHeight));
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    };

    this._onPointerMove = (e: PointerEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.pointer.tx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.ty = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.pointerRayDirty = true;
    };

    this._onClick = (e: MouseEvent) => {
      if (this.flipAnim || this.camAnim) return;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this._activeInteractables(), false);
      const hit = hits[0]?.object?.userData;
      if (hit?.interactive) {
        this.cb.onSelect(hit.interactive);
      } else if (typeof hit?.tabSpread === "number") {
        this.flipToSpread(hit.tabSpread);
      }
    };

    window.addEventListener("resize", this._onResize);
    this.canvas.addEventListener("pointermove", this._onPointerMove);
    this.canvas.addEventListener("click", this._onClick);
  }

  setReduceMotion(val: boolean) {
    this.reduceMotion = val;
  }

  focusScene(sceneId: BookInteractId) {
    this.selectedScene = sceneId;
    const entry = this.sceneNodes.get(sceneId);
    if (!entry || !this.eggStandee) return;

    const endPos = entry.group.position.clone().lerp(this.eggHome, 0.42);
    endPos.y = this.eggHome.y;

    if (this.reduceMotion) {
      this.eggStandee.position.copy(endPos);
      return;
    }
    this.eggAnim = {
      start: performance.now(),
      duration: 520,
      from: this.eggStandee.position.clone(),
      to: endPos,
    };
  }

  resetSelection() {
    this.selectedScene = null;
    if (this.eggStandee) {
      if (this.reduceMotion) {
        this.eggStandee.position.copy(this.eggHome);
      } else {
        this.eggAnim = {
          start: performance.now(),
          duration: 400,
          from: this.eggStandee.position.clone(),
          to: this.eggHome.clone(),
        };
      }
    }
  }

  pushIntoScene(sceneId: SceneId, onDone: () => void) {
    const entry = this.sceneNodes.get(sceneId);
    if (!entry || this.reduceMotion) {
      onDone();
      return;
    }
    const targetNode = entry.group;

    const focusPoint = new THREE.Vector3(
      targetNode.position.x,
      targetNode.position.y + targetNode.userData.height * 0.46,
      targetNode.position.z
    );
    const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      targetNode.rotation.y
    );
    const destCam = focusPoint
      .clone()
      .addScaledVector(forward, 1.55)
      .add(new THREE.Vector3(0, 0.12, 0));

    this.camAnim = {
      start: performance.now(),
      duration: 820,
      fromPos: this.camera.position.clone(),
      toPos: destCam,
      fromLook: this.currentLookAt.clone(),
      toLook: focusPoint,
      onDone,
    };
  }

  private _updateHoverTags() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const temp = new THREE.Vector3();
    for (const [id, item] of this.pinElements) {
      const onCurrentPage = item.spreadIndex === undefined || item.spreadIndex === this.currentSpread;
      const visible = onCurrentPage && !this.flipAnim && !this.camAnim && !this.selectedScene && this.hoveredId === id;
      item.el.classList.toggle("is-visible", visible);
      if (visible) {
        temp.set(item.group.position.x, item.group.position.y + item.height + 0.18, item.group.position.z);
        temp.project(this.camera);
        const sx = (temp.x * 0.5 + 0.5) * rect.width;
        const sy = (-temp.y * 0.5 + 0.5) * rect.height;
        item.el.style.left = `${sx.toFixed(1)}px`;
        item.el.style.top = `${sy.toFixed(1)}px`;
      }
    }
  }

  private _runHoverRaycast() {
    if (!this.pointerRayDirty) return;
    this.pointerRayDirty = false;
    if (this.flipAnim || this.camAnim) {
      this.canvas.style.cursor = "default";
      return;
    }
    this.ndc.set(this.pointer.tx, this.pointer.ty);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this._activeInteractables(), false);
    const hit = hits[0]?.object?.userData;

    const nextHover: BookInteractId | null = hit?.interactive || null;
    const nextTab: number | null = typeof hit?.tabSpread === "number" ? hit.tabSpread : null;

    if (nextHover !== this.hoveredId) {
      this.hoveredId = nextHover;
      this.cb.onHover?.(nextHover);
    }
    if (nextTab !== this.hoveredTab) {
      this.hoveredTab = nextTab;
      this.cb.onHoverTab?.(nextTab);
    }
    this.canvas.style.cursor = nextHover || nextTab !== null ? "pointer" : "default";
  }

  private _startLoop() {
    const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const easeInQuad = (t: number) => t * t;
    const easeOutBack = (t: number) => {
      const c1 = 1.15;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    };

    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      if (document.hidden) return;
      this.frameCount++;

      this._runHoverRaycast();

      if (!this.reduceMotion && !this.camAnim) {
        this.pointer.x += (this.pointer.tx - this.pointer.x) * 0.055;
        this.pointer.y += (this.pointer.ty - this.pointer.y) * 0.055;
        this.worldGroup.rotation.y = this.pointer.x * 0.045;
        this.worldGroup.rotation.x = -this.pointer.y * 0.022;
      } else if (!this.camAnim) {
        this.worldGroup.rotation.y *= 0.88;
        this.worldGroup.rotation.x *= 0.88;
      }

      // Smoothly slide active / hovered right-edge colored cardstock tabs
      const targetTabSpread = this.flipAnim ? this.flipAnim.toSpread : this.currentSpread;
      for (const t of this.tabMeshes) {
        const isActive = t.spreadIndex === targetTabSpread;
        const isHovered = t.spreadIndex === this.hoveredTab;
        const targetX = t.baseX + (isHovered ? 0.22 : isActive ? 0.12 : 0);
        const dx = (targetX - t.mesh.position.x) * 0.16;
        if (Math.abs(dx) > 0.0005) {
          t.mesh.position.x += dx;
          this.shadowDirty = true;
        }
      }

      // 3-Stage Zero-Clipping Pop-Up Page-Flip Choreography:
      // [0.00..0.24] ALL standees fold inward flat -> [0.24..0.74] curved sheet sweeps -> [0.74..1.00] staggered spring-up
      let flipGlowFactor = 1;
      if (this.flipAnim) {
        this.shadowDirty = true;
        const elapsed = now - this.flipAnim.start;
        const t = Math.min(1, elapsed / this.flipAnim.duration);
        const { fromSpread, toSpread, dir } = this.flipAnim;

        if (t < 0.24) {
          // Stage 1: Smoothly fold outgoing chapter + shared pop-up stage props flat onto arched page
          const fp = easeInQuad(Math.min(1, t / 0.24));
          for (const st of this.spreadStandees[fromSpread]) this._setStandeeFold(st, fp);
          for (const st of this.sharedStandees) this._setStandeeFold(st, fp);
          if (this.buddyGroup) this._setStandeeFold(this.buddyGroup, fp);
          this.flipSheet.visible = false;
          flipGlowFactor = 1 - fp;
        } else if (t <= 0.74) {
          // Stage 2: Every standee is 100% flat below flipSheet clearance; sweep curling page cleanly across spine
          for (const st of this.spreadStandees[this.currentSpread]) this._setStandeeFold(st, 1);
          for (const st of this.sharedStandees) this._setStandeeFold(st, 1);
          if (this.buddyGroup) this._setStandeeFold(this.buddyGroup, 1);

          const turnT = Math.min(1, Math.max(0, (t - 0.24) / 0.5));
          this.flipSheet.visible = true;
          this._updateFlipSheet(turnT, dir);
          flipGlowFactor = 0;

          if (!this.flipAnim.swapped && turnT >= 0.5) {
            this.flipAnim.swapped = true;
            this.spreadGroups[fromSpread].visible = false;
            this.spreadGroups[toSpread].visible = true;
            this.currentSpread = toSpread;
          }
        } else {
          // Stage 3: Flip sheet has landed; pop up shared stage props & incoming chapter standees!
          this.flipSheet.visible = false;
          if (!this.flipAnim.swapped) {
            this.flipAnim.swapped = true;
            this.spreadGroups[fromSpread].visible = false;
            this.spreadGroups[toSpread].visible = true;
            this.currentSpread = toSpread;
          }
          const baseRise = Math.min(1, (t - 0.74) / 0.26);
          for (let i = 0; i < this.sharedStandees.length; i++) {
            const delay = Math.min(0.16, (i % 4) * 0.04);
            const localP = Math.min(1, Math.max(0, (baseRise - delay) / (1 - delay)));
            this._setStandeeFold(this.sharedStandees[i], 1 - easeOutBack(localP));
          }
          if (this.buddyGroup) {
            this._setStandeeFold(this.buddyGroup, 1 - easeOutBack(baseRise));
          }
          const incoming = this.spreadStandees[toSpread];
          for (let idx = 0; idx < incoming.length; idx++) {
            const delay = Math.min(0.24, idx * 0.055);
            const localP = Math.min(1, Math.max(0, (baseRise - delay) / (1 - delay)));
            this._setStandeeFold(incoming[idx], 1 - easeOutBack(localP));
          }
          flipGlowFactor = baseRise;
        }

        if (t >= 1) {
          this.flipSheet.visible = false;
          this.currentSpread = toSpread;
          this._applySpreadVisibility(toSpread);
          if (this.eggStandee) this.eggStandee.position.copy(this.eggHome);
          this.flipAnim = null;
          this.pointerRayDirty = true;
        }
      }

      // Candlelit shimmer on warm lantern & star glow orbs (brightens smoothly on hover!)
      for (const orb of this.glowOrbs) {
        const pulse = this.reduceMotion ? 0 : Math.sin(now * 0.0018 + orb.phase);
        const isHoveredOwner = Boolean(
          !this.flipAnim && orb.ownerId && (this.hoveredId === orb.ownerId || this.selectedScene === orb.ownerId)
        );
        const pageFactor = orb.spreadIndex !== undefined ? flipGlowFactor : (this.flipAnim ? Math.max(0.18, flipGlowFactor) : 1);
        const boostScale = isHoveredOwner ? 1.28 : 1.0;
        const targetOpacity =
          (isHoveredOwner ? Math.min(0.62, orb.baseOpacity + 0.24) : orb.baseOpacity) *
          (0.92 + pulse * 0.1) *
          pageFactor;
        const s = orb.baseScale * boostScale * (1 + pulse * 0.055);
        orb.sprite.scale.set(s, s, 1);
        orb.sprite.material.opacity += (targetOpacity - orb.sprite.material.opacity) * 0.16;
      }

      // Hover lift for active spread standees (only when not flipping)
      if (!this.flipAnim) {
        for (const [id, entry] of this.sceneNodes) {
          if (entry.spreadIndex !== undefined && entry.spreadIndex !== this.currentSpread) continue;
          const isHot = this.hoveredId === id || this.selectedScene === id;
          const gentleBob = id === "buddy" && !this.reduceMotion ? Math.sin(now * 0.0028) * 0.045 : 0;
          const targetY = entry.group.userData.baseY + (isHot && !this.reduceMotion ? 0.15 : 0) + gentleBob;
          const dy = (targetY - entry.group.position.y) * 0.15;
          if (Math.abs(dy) > 0.0004) {
            entry.group.position.y += dy;
            if (id !== "buddy" || this.frameCount % 4 === 0) {
              this.shadowDirty = true;
            }
          }
        }
      }

      if (this.eggAnim && this.eggStandee && !this.flipAnim) {
        this.shadowDirty = true;
        const t = Math.min(1, (now - this.eggAnim.start) / this.eggAnim.duration);
        const e = easeInOutCubic(t);
        this.eggStandee.position.lerpVectors(this.eggAnim.from, this.eggAnim.to, e);
        this.eggStandee.position.y = this.eggHome.y + Math.sin(t * Math.PI * 2) * 0.18 * (1 - t * 0.3);
        if (t >= 1) {
          this.eggStandee.position.copy(this.eggAnim.to);
          this.eggAnim = null;
        }
      }

      if (this.camAnim) {
        const t = Math.min(1, (now - this.camAnim.start) / this.camAnim.duration);
        const e = easeInOutCubic(t);
        this.camera.position.lerpVectors(this.camAnim.fromPos, this.camAnim.toPos, e);
        this.currentLookAt.lerpVectors(this.camAnim.fromLook, this.camAnim.toLook, e);
        this.camera.lookAt(this.currentLookAt);
        if (t >= 1) {
          const cb = this.camAnim.onDone;
          this.camAnim = null;
          cb();
        }
      }

      this._updateHoverTags();
      if (this.shadowDirty) {
        this.renderer.shadowMap.needsUpdate = true;
        this.shadowDirty = false;
      }
      this.renderer.render(this.scene, this.camera);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  dispose() {
    this.disposed = true;
    if (this.preloadTimer) clearTimeout(this.preloadTimer);
    if (this.rafId) cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this._onResize);
    this.canvas.removeEventListener("pointermove", this._onPointerMove);
    this.canvas.removeEventListener("click", this._onClick);
    this.labelRoot.innerHTML = "";
    this.pinElements.clear();
    this.sceneNodes.clear();
    this.sharedInteractables = [];
    this.sharedStandees = [];
    this.spreadInteractables = [[], [], []];
    this.glowOrbs = [];
    this.depthMatCache.clear();
    try {
      for (const tex of this.texCache.values()) tex?.dispose?.();
      this.texCache.clear();
      this.easelMat?.dispose?.();
      this.glowTex?.dispose();
      this.renderer?.dispose();
    } catch {
      // ignore disposal errors on lost context
    }
  }
}
