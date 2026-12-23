import * as THREE from "../lib/three.module.min.js";
import { loadGLB, type LoadedGLB } from "../lib/glb-loader";

export type TeaShopInteractId = "menu" | "egghero" | "pearl" | "jasmine" | "lemon" | "clerk";
export type ClerkExpression = "smile" | "speak" | "listen" | "laugh" | "blink";

export interface TeaShop3DCallbacks {
  onInteract: (id: TeaShopInteractId) => void;
  onHover?: (id: TeaShopInteractId | null, label: string | null, x: number, y: number) => void;
}

export interface TeaShop3DState {
  clerkEmotion: "smile" | "listen" | "serve";
  speaking: boolean;
  listening: boolean;
  thinking: boolean;
  phase: "ordering" | "confirming" | "preparing" | "pickup" | "collected" | "ended";
  orderedProducts: string[];
  helpOpen: boolean;
  reduceMotion: boolean;
  dialogueNonce?: number;
}

const TEX_BASE = `${import.meta.env.BASE_URL}art/tea-shop-3d/`;
const MODELS_BASE = `${import.meta.env.BASE_URL}models/`;

const INTERACT_LABELS: Record<TeaShopInteractId, string> = {
  menu: "查看大字菜单",
  egghero: "呼唤蛋蛋帮忙",
  pearl: "珍珠奶茶 ¥12",
  jasmine: "茉莉奶绿 ¥10",
  lemon: "柠檬果茶 ¥9",
  clerk: "奶茶店店员",
};

function createCurvedDecalGeo(
  rx: number,
  ry: number,
  rz: number,
  width: number,
  height: number,
  pushOut: number,
) {
  const geo = new THREE.PlaneGeometry(width, height, 16, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / rx;
    const ny = y / ry;
    const r2 = Math.min(0.88, nx * nx + ny * ny);
    const z = rz * (Math.sqrt(1 - r2) - 1) + pushOut;
    pos.setZ(i, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Build a soft warm morning studio environment texture via PMREMGenerator so clay & glass look genuinely lit. */
function buildMorningStudioEnv(renderer: any) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color("#f5eee2");

  // Warm cream ceiling softbox
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.MeshBasicMaterial({ color: "#fff8eb", side: THREE.DoubleSide }),
  );
  ceiling.position.set(0, 6, 0);
  ceiling.rotation.x = Math.PI / 2;
  envScene.add(ceiling);

  // Bright morning blue-white left window light card
  const leftWin = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({ color: "#d6eeff", side: THREE.DoubleSide }),
  );
  leftWin.position.set(-7, 2.5, 1);
  leftWin.rotation.y = Math.PI / 2;
  envScene.add(leftWin);

  // Warm golden-amber lantern glow card upper right
  const warmGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 6),
    new THREE.MeshBasicMaterial({ color: "#ffe3aa", side: THREE.DoubleSide }),
  );
  warmGlow.position.set(6, 3.2, 2);
  warmGlow.rotation.y = -Math.PI / 2;
  envScene.add(warmGlow);

  // Soft honey-wood floor bounce
  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 16),
    new THREE.MeshBasicMaterial({ color: "#e5c49a", side: THREE.DoubleSide }),
  );
  floorBounce.position.set(0, -5, 0);
  floorBounce.rotation.x = -Math.PI / 2;
  envScene.add(floorBounce);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse((o: any) => {
    o.geometry?.dispose?.();
    o.material?.dispose?.();
  });
  return rt;
}

function createContactShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
  grad.addColorStop(0, "rgba(74, 42, 16, 0.38)");
  grad.addColorStop(0.55, "rgba(74, 42, 16, 0.16)");
  grad.addColorStop(1, "rgba(74, 42, 16, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawChalkboardCanvas(canvas: HTMLCanvasElement, ordered: string[]) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#1c4a39");
  grad.addColorStop(0.55, "#235744");
  grad.addColorStop(1, "#194234");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle dusty chalk smudge + warm diagonal morning sun glare on upper-right slate
  ctx.fillStyle = "rgba(255, 250, 236, 0.032)";
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    ctx.ellipse(
      (i * 173) % w,
      (i * 97) % h,
      62 + (i % 4) * 26,
      26 + (i % 3) * 14,
      (i % 5) * 0.25,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  const sheen = ctx.createLinearGradient(0, 0, w * 0.85, h * 0.9);
  sheen.addColorStop(0, "rgba(255, 248, 224, 0.08)");
  sheen.addColorStop(0.5, "rgba(255, 248, 224, 0.0)");
  sheen.addColorStop(1, "rgba(0, 18, 12, 0.12)");
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  const rows: { id: string; name: string; price: string }[] = [
    { id: "pearl", name: "珍珠奶茶", price: "¥12" },
    { id: "jasmine", name: "茉莉奶绿", price: "¥10" },
    { id: "lemon", name: "柠檬果茶", price: "¥9" },
  ];

  ctx.textBaseline = "middle";
  const fontStack = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
  rows.forEach((row, idx) => {
    const y = 135 + idx * 175;
    const selected = ordered.includes(row.id);

    if (selected) {
      ctx.fillStyle = "rgba(247, 210, 96, 0.18)";
      ctx.beginPath();
      ctx.roundRect(54, y - 62, w - 108, 124, 24);
      ctx.fill();
    }

    ctx.font = `700 84px ${fontStack}`;
    ctx.fillStyle = selected ? "#fff3b8" : "#f8f4e6";
    ctx.textAlign = "left";
    ctx.fillText(row.name, 88, y);

    ctx.font = `700 82px ${fontStack}`;
    ctx.textAlign = "right";
    ctx.fillText(row.price, w - 88, y);

    if (selected) {
      ctx.strokeStyle = "#f7d060";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(88, y + 50);
      ctx.lineTo(w - 88, y + 48);
      ctx.stroke();
    }
  });
}

/**
 * Draws a feathered-edge warm peach clay skin base + crisp dynamic expression sprite
 * (smile / speak / listen / laugh / natural blink) so the 3D clerk blinks and speaks vividly!
 */
function renderDynamicClerkFace(
  canvas: HTMLCanvasElement,
  expr: ClerkExpression,
  sprites: Partial<Record<"smile" | "speak" | "listen" | "laugh", HTMLImageElement>>,
) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Softly feathered warm peach clay skin oval sized generously to completely mask baked eyes/mouth cleanly!
  ctx.save();
  const skinGrad = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.24, w * 0.5, h * 0.48, w * 0.49);
  skinGrad.addColorStop(0, "rgba(249, 227, 203, 1.0)");
  skinGrad.addColorStop(0.78, "rgba(249, 227, 203, 0.99)");
  skinGrad.addColorStop(0.91, "rgba(249, 227, 203, 0.65)");
  skinGrad.addColorStop(1, "rgba(249, 227, 203, 0)");
  ctx.fillStyle = skinGrad;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.48, w * 0.48, h * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (expr === "blink") {
    // Soft gentle closed-eye blink arcs + warm smile + rosy cheeks
    ctx.save();
    ctx.fillStyle = "rgba(242, 168, 152, 0.36)";
    ctx.beginPath();
    ctx.ellipse(w * 0.23, h * 0.56, w * 0.088, h * 0.052, 0, 0, Math.PI * 2);
    ctx.ellipse(w * 0.77, h * 0.56, w * 0.088, h * 0.052, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#563322";
    ctx.lineWidth = 16;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(w * 0.31, h * 0.42, w * 0.08, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w * 0.69, h * 0.42, w * 0.08, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.60, w * 0.058, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const sprite = sprites[expr];
  if (sprite && sprite.complete && sprite.naturalWidth > 0) {
    // Crop slight outer transparent padding so eyes/blush/smile match the lively lookdev proportions
    const sw = sprite.naturalWidth;
    const sh = sprite.naturalHeight;
    const cropX = sw * 0.08;
    const cropY = sh * 0.08;
    ctx.drawImage(sprite, cropX, cropY, sw - cropX * 2, sh - cropY * 2, w * 0.04, h * 0.03, w * 0.92, h * 0.92);
  }
}

export class TeaShop3DScene {
  private canvas: HTMLCanvasElement;
  private cb: TeaShop3DCallbacks;
  private renderer: any;
  private scene: any;
  private camera: any;
  private envRenderTarget: any = null;
  private raycaster = new THREE.Raycaster();
  private resizeObserver: ResizeObserver | null = null;
  private rafId = 0;
  private disposed = false;

  // Assets to dispose cleanly
  private textures: any[] = [];
  private loadedGlbs: LoadedGLB[] = [];
  private chalkboardCanvas: HTMLCanvasElement;
  private chalkboardTex: any = null;
  private reactionSparkle: any = null;
  private reactionNote: any = null;

  // Dynamic lively clerk facial expression system
  private clerkFaceCanvas: HTMLCanvasElement;
  private clerkFaceTex: any = null;
  private clerkFaceSprites: Partial<Record<"smile" | "speak" | "listen" | "laugh", HTMLImageElement>> = {};
  private currentClerkExpr: ClerkExpression = "smile";
  private nextBlinkAt = 0;
  private blinkUntil = 0;
  private speakBurstUntil = 0;

  // Interactive & animated scene nodes
  private clerkGroup: any = null;
  private clerkModelRoot: any = null;
  private eggGroup: any = null;
  private interactGroups = new Map<TeaShopInteractId, { group: any; baseY: number; baseScale: number }>();
  private pickables: any[] = [];

  // Continuous Safe-Zone Camera & orbit look-around state
  private readonly lookTarget = new THREE.Vector3(0, 1.04, -0.08);
  private dynamicBaseRadius = 5.45;
  private yaw = 0;
  private pitch = 0.045;
  private targetYaw = 0;
  private targetPitch = 0.045;
  private zoomOffset = 0;
  private targetZoomOffset = 0;
  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartYaw = 0;
  private dragStartPitch = 0;
  private dragMoved = 0;
  private hoveredId: TeaShopInteractId | null = null;
  private pointerNormX = 0;
  private pointerNormY = 0;

  private state: TeaShop3DState = {
    clerkEmotion: "smile",
    speaking: false,
    listening: false,
    thinking: false,
    phase: "ordering",
    orderedProducts: [],
    helpOpen: false,
    reduceMotion: false,
  };
  private lastOrderedKey = "";
  private lastDialogueNonce = -1;
  private startTime = performance.now();

  constructor(canvas: HTMLCanvasElement, cb: TeaShop3DCallbacks) {
    this.canvas = canvas;
    this.cb = cb;

    this.chalkboardCanvas = document.createElement("canvas");
    this.chalkboardCanvas.width = 1024;
    this.chalkboardCanvas.height = 620;

    this.clerkFaceCanvas = document.createElement("canvas");
    this.clerkFaceCanvas.width = 512;
    this.clerkFaceCanvas.height = 512;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#f5eee2");

    // Soft warm morning studio IBL for rich matte clay & translucent glass rendering
    this.envRenderTarget = buildMorningStudioEnv(this.renderer);
    this.scene.environment = this.envRenderTarget.texture;

    this.camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 40);
    this.updateCameraTransform();

    this.nextBlinkAt = performance.now() + 2600;
    this.speakBurstUntil = performance.now() + 1800;

    this.setupLighting();
    this.preloadClerkFaceSprites();
    this.buildScene();
    this.bindEvents();
    this.handleResize();
    this.loop();
  }

  private loadTex(relPath: string, repeatX = 1, repeatY = 1, clamp = false) {
    const loader = new THREE.TextureLoader();
    const tex = loader.load(TEX_BASE + relPath);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (clamp) {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    } else {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    }
    this.textures.push(tex);
    return tex;
  }

  private preloadClerkFaceSprites() {
    const names: ("smile" | "speak" | "listen" | "laugh")[] = ["smile", "speak", "listen", "laugh"];
    for (const name of names) {
      const img = new Image();
      img.onload = () => {
        if (!this.disposed && this.clerkFaceTex) {
          renderDynamicClerkFace(this.clerkFaceCanvas, this.currentClerkExpr, this.clerkFaceSprites);
          this.clerkFaceTex.needsUpdate = true;
        }
      };
      img.src = `${TEX_BASE}sprites/clerk/${name}.png`;
      this.clerkFaceSprites[name] = img;
    }
  }

  private setupLighting() {
    // Soft morning lighting for dynamic 3D characters, ivy, glass jars, and frosted cups
    // (The static room/counter/awning/shelf/lanterns already carry true Blender Cycles GI+AO lightmaps!)
    const hemi = new THREE.HemisphereLight("#fffdf8", "#e5c8a2", 1.12);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight("#fff5e0", 1.32);
    sun.position.set(-4.2, 5.2, 3.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 16;
    sun.shadow.camera.left = -4.2;
    sun.shadow.camera.right = 4.2;
    sun.shadow.camera.top = 3.8;
    sun.shadow.camera.bottom = -1.6;
    sun.shadow.bias = -0.0006;
    sun.shadow.radius = 4;
    this.scene.add(sun);

    const skyFill = new THREE.DirectionalLight("#cce8ff", 0.48);
    skyFill.position.set(-5.0, 2.2, 1.5);
    this.scene.add(skyFill);

    const lanternWarmR = new THREE.PointLight("#ffe29e", 0.58, 6.2, 1.6);
    lanternWarmR.position.set(2.1, 2.3, 0.2);
    this.scene.add(lanternWarmR);

    const rimLight = new THREE.DirectionalLight("#fff8ec", 0.65);
    rimLight.position.set(1.4, 2.7, -3.0);
    this.scene.add(rimLight);
  }

  private registerInteractable(id: TeaShopInteractId, group: any) {
    this.interactGroups.set(id, { group, baseY: group.position.y, baseScale: group.scale.x || 1 });
    group.traverse((obj: any) => {
      if (obj.isMesh) {
        obj.userData.interactId = id;
        this.pickables.push(obj);
      }
    });
  }

  private buildScene() {
    const contactShadowTex = createContactShadowTexture();
    this.textures.push(contactShadowTex);

    // 1. Load Blender 5.2.5 Cycles Path-Traced Baked Environment (room, beveled counter, awning, pleated lanterns, chalkboard frame, 2-tier shelf & glass jars)
    void loadGLB(MODELS_BASE + "tea-shop-env.glb", { matteClay: false, shadows: false })
      .then((glb) => {
        if (this.disposed) {
          glb.dispose();
          return;
        }
        this.loadedGlbs.push(glb);
        this.scene.add(glb.scene);
      })
      .catch(() => {});

    // 2. Luminous Morning Sky & Sunlit Foliage Parallax Plane right outside the angled left window!
    const windowTex = this.loadTex("web/04-morning-window.webp", 1, 1, true);
    const skyPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 5.2),
      new THREE.MeshBasicMaterial({ map: windowTex }),
    );
    skyPlane.position.set(-4.15, 1.95, -0.82);
    skyPlane.rotation.y = Math.PI / 2 - 0.34;
    this.scene.add(skyPlane);

    // 3. Dynamic Interactive Chalkboard Menu Canvas mounted cleanly inside the Cycles-baked wooden frame
    this.buildInteractiveChalkboard();

    // 4. Center Behind Counter: Real Blender-smoothed Q-version Clerk (clerk.glb) + Lively Animated Face + Gaze Tracking
    this.buildClerk();

    // 5. Counter Left: Real Hunyuan3D + Blender-smoothed EggHero (egghero.glb) holding cue card
    this.buildEggHero(contactShadowTex);

    // 6. Right Wooden Shelf: Real Hunyuan3D + Blender-smoothed Lush Potted Trailing Clay Ivy (ivy.glb)
    this.buildTrailingIvy();

    // 7. Counter Right: 3 High-Craft Frosted Translucent Milk Tea Cups with soft contact shadows
    this.buildDrinkCup("pearl", 0.98, 0.805, 0.38, "#deb382", true, false, contactShadowTex);
    this.buildDrinkCup("jasmine", 1.54, 0.805, 0.36, "#a7ce74", false, false, contactShadowTex);
    this.buildDrinkCup("lemon", 2.1, 0.805, 0.38, "#f7d452", false, true, contactShadowTex);
  }

  private buildInteractiveChalkboard() {
    const group = new THREE.Group();
    group.position.set(-1.92, 1.88, -1.405);

    drawChalkboardCanvas(this.chalkboardCanvas, []);
    this.chalkboardTex = new THREE.CanvasTexture(this.chalkboardCanvas);
    this.chalkboardTex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(this.chalkboardTex);

    const slate = new THREE.Mesh(
      new THREE.PlaneGeometry(1.72, 1.06),
      new THREE.MeshBasicMaterial({ map: this.chalkboardTex }),
    );
    group.add(slate);

    this.scene.add(group);
    this.registerInteractable("menu", group);
  }

  private buildClerk() {
    const clerk = new THREE.Group();
    clerk.position.set(-0.08, -0.02, -0.32);

    const modelRoot = new THREE.Group();
    clerk.add(modelRoot);

    // Dynamic curved feathered face expression layer positioned surgically on clerk's cheeks (under sculpted bangs!)
    this.clerkFaceTex = new THREE.CanvasTexture(this.clerkFaceCanvas);
    this.clerkFaceTex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(this.clerkFaceTex);
    renderDynamicClerkFace(this.clerkFaceCanvas, "smile", this.clerkFaceSprites);
    this.clerkFaceTex.needsUpdate = true;

    // Measured & visually verified coverage on clerk.glb (before 1.36x scale):
    // Covers the full eye+brow+mouth region cleanly (y=1.245, z=0.286) while staying neatly below bangs (z=0.336)
    const faceGeo = createCurvedDecalGeo(0.32, 0.27, 0.24, 0.44, 0.35, 0.009);
    const faceMat = new THREE.MeshStandardMaterial({
      map: this.clerkFaceTex,
      transparent: true,
      roughness: 0.9,
      metalness: 0,
      depthWrite: false,
      emissive: new THREE.Color("#fff5e8"),
      emissiveMap: this.clerkFaceTex,
      emissiveIntensity: 0.14,
    });
    const faceOverlay = new THREE.Mesh(faceGeo, faceMat);
    faceOverlay.position.set(0.008, 1.248 * 1.36, 0.285 * 1.36);
    faceOverlay.scale.setScalar(1.36);
    faceOverlay.rotation.z = -0.05;
    modelRoot.add(faceOverlay);

    // Floating Animal Crossing reaction sprites beside clerk head
    const sparkleTex = this.loadTex("sprites/decals/sparkle.png", 1, 1, true);
    this.reactionSparkle = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: sparkleTex, transparent: true, opacity: 0.92 }),
    );
    this.reactionSparkle.position.set(0.76, 2.02, 0.22);
    this.reactionSparkle.scale.set(0.32, 0.32, 1);
    clerk.add(this.reactionSparkle);

    const noteTex = this.loadTex("sprites/decals/note.png", 1, 1, true);
    this.reactionNote = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: noteTex, transparent: true, opacity: 0 }),
    );
    this.reactionNote.position.set(0.76, 2.08, 0.24);
    this.reactionNote.scale.set(0.32, 0.32, 1);
    clerk.add(this.reactionNote);

    this.clerkModelRoot = modelRoot;
    this.clerkGroup = clerk;
    this.scene.add(clerk);

    void loadGLB(MODELS_BASE + "clerk.glb", { matteClay: true, minRoughness: 0.88, shadows: true })
      .then((glb) => {
        if (this.disposed) {
          glb.dispose();
          return;
        }
        this.loadedGlbs.push(glb);
        glb.scene.scale.setScalar(1.36);
        modelRoot.add(glb.scene);
        this.registerInteractable("clerk", clerk);
      })
      .catch(() => {});
  }

  private buildEggHero(contactShadowTex: any) {
    const eggGroup = new THREE.Group();
    eggGroup.position.set(-1.58, 0.805, 0.34);
    eggGroup.rotation.y = 0.22;

    // Soft grounded shadow under EggHero
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.84, 0.56),
      new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.004;
    eggGroup.add(shadow);

    this.eggGroup = eggGroup;
    this.scene.add(eggGroup);

    void loadGLB(MODELS_BASE + "egghero.glb", { matteClay: true, minRoughness: 0.9, shadows: true })
      .then((glb) => {
        if (this.disposed) {
          glb.dispose();
          return;
        }
        this.loadedGlbs.push(glb);
        glb.scene.scale.setScalar(1.04);
        eggGroup.add(glb.scene);
        this.registerInteractable("egghero", eggGroup);
      })
      .catch(() => {});
  }

  private buildTrailingIvy() {
    const ivyGroup = new THREE.Group();
    // Place terracotta pot cleanly on top of the right wooden shelf, fully visible next to the honey lantern!
    ivyGroup.position.set(2.54, 1.48, -1.20);
    ivyGroup.rotation.y = -0.14;
    this.scene.add(ivyGroup);

    void loadGLB(MODELS_BASE + "ivy.glb", { matteClay: true, minRoughness: 0.86, shadows: true })
      .then((glb) => {
        if (this.disposed) {
          glb.dispose();
          return;
        }
        this.loadedGlbs.push(glb);
        glb.scene.scale.setScalar(1.12);
        ivyGroup.add(glb.scene);
      })
      .catch(() => {});
  }

  private buildDrinkCup(
    id: "pearl" | "jasmine" | "lemon",
    x: number,
    y: number,
    z: number,
    liquidColor: string,
    hasPearls: boolean,
    hasLemon: boolean,
    contactShadowTex: any,
  ) {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    // Grounded tabletop contact shadow
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.46, 0.42),
      new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.004;
    group.add(shadow);

    // Rich tea liquid inner fill + creamy foam cap
    const liquid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.174, 0.132, 0.36, 28),
      new THREE.MeshStandardMaterial({ color: liquidColor, roughness: 0.65, metalness: 0 }),
    );
    liquid.position.y = 0.19;
    liquid.castShadow = true;
    group.add(liquid);

    const foam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.175, 0.174, 0.025, 28),
      new THREE.MeshStandardMaterial({ color: "#fffbf0", roughness: 0.82 }),
    );
    foam.position.y = 0.375;
    group.add(foam);

    // Real 3D tapioca pearls settled in bottom of Pearl Milk Tea
    if (hasPearls) {
      const pearlMat = new THREE.MeshStandardMaterial({ color: "#4a2b17", roughness: 0.35, metalness: 0.02 });
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const row = i % 2;
        const r = row === 0 ? 0.118 : 0.104;
        const p = new THREE.Mesh(new THREE.SphereGeometry(0.029, 12, 10), pearlMat);
        p.position.set(Math.cos(a) * r, 0.042 + row * 0.046, Math.sin(a) * r);
        group.add(p);
      }
    }

    // Crisp hand-painted lemon slice decal inside Lemon Fruit Tea
    if (hasLemon) {
      const lemonTex = this.loadTex("sprites/decals/lemon.png", 1, 1, true);
      const lemonGeo = createCurvedDecalGeo(0.17, 0.18, 0.165, 0.24, 0.24, 0.01);
      const lemonDecal = new THREE.Mesh(
        lemonGeo,
        new THREE.MeshStandardMaterial({
          map: lemonTex,
          transparent: true,
          alphaTest: 0.08,
          roughness: 0.72,
          depthWrite: false,
        }),
      );
      lemonDecal.position.set(0, 0.19, 0.165);
      group.add(lemonDecal);
    }

    // Translucent frosted cup catching studio IBL highlights
    const cupMat = new THREE.MeshStandardMaterial({
      color: "#ffffff",
      transparent: true,
      opacity: 0.34,
      roughness: 0.18,
      metalness: 0.02,
      depthWrite: false,
    });
    const cupWall = new THREE.Mesh(new THREE.CylinderGeometry(0.194, 0.146, 0.44, 28), cupMat);
    cupWall.position.y = 0.22;
    group.add(cupWall);

    // Domed translucent lid + collar ring
    const lidMat = new THREE.MeshStandardMaterial({
      color: "#fffdf8",
      transparent: true,
      opacity: 0.68,
      roughness: 0.24,
      metalness: 0.02,
      depthWrite: false,
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.196, 0.018, 12, 32), lidMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.44;
    group.add(rim);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.193, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
      lidMat,
    );
    dome.scale.set(1, 0.62, 1);
    dome.position.y = 0.44;
    group.add(dome);

    // Chunky bamboo-cream straw
    const straw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.028, 0.29, 16),
      new THREE.MeshStandardMaterial({ color: "#ebd6b0", roughness: 0.84 }),
    );
    straw.position.set(0.02, 0.58, 0);
    straw.rotation.z = -0.1;
    straw.castShadow = true;
    group.add(straw);

    this.scene.add(group);
    this.registerInteractable(id, group);
  }

  private setClerkExpression(expr: ClerkExpression) {
    if (expr === this.currentClerkExpr || !this.clerkFaceTex) return;
    this.currentClerkExpr = expr;
    renderDynamicClerkFace(this.clerkFaceCanvas, expr, this.clerkFaceSprites);
    this.clerkFaceTex.needsUpdate = true;
  }

  public setState(next: TeaShop3DState) {
    this.state = next;

    // Trigger lively talking animation burst whenever a new clerk reply arrives!
    if (next.dialogueNonce !== undefined && next.dialogueNonce !== this.lastDialogueNonce) {
      this.lastDialogueNonce = next.dialogueNonce;
      this.speakBurstUntil = performance.now() + 1850;
    }

    const orderedKey = [...next.orderedProducts].sort().join(",");
    if (orderedKey !== this.lastOrderedKey && this.chalkboardTex) {
      this.lastOrderedKey = orderedKey;
      drawChalkboardCanvas(this.chalkboardCanvas, next.orderedProducts);
      this.chalkboardTex.needsUpdate = true;
    }

    if (next.reduceMotion) {
      this.targetYaw = 0;
      this.targetPitch = 0.045;
      this.targetZoomOffset = 0;
    }
  }

  private pickAt(clientX: number, clientY: number): TeaShopInteractId | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (!hits.length) return null;
    return (hits[0].object.userData.interactId as TeaShopInteractId) ?? null;
  }

  private projectLabelPos(id: TeaShopInteractId) {
    const entry = this.interactGroups.get(id);
    if (!entry) return { x: 0, y: 0 };
    const world = new THREE.Vector3();
    entry.group.getWorldPosition(world);
    world.y += id === "menu" ? 0.68 : id === "clerk" ? 2.15 : id === "egghero" ? 0.85 : 0.72;
    world.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (world.x * 0.5 + 0.5) * rect.width,
      y: (-world.y * 0.5 + 0.5) * rect.height,
    };
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    this.dragging = true;
    this.dragMoved = 0;
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    this.dragStartYaw = this.targetYaw;
    this.dragStartPitch = this.targetPitch;
    this.canvas.setPointerCapture(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width && rect.height) {
      this.pointerNormX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNormY = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    }

    if (this.dragging && !this.state.reduceMotion) {
      const dx = event.clientX - this.dragStartX;
      const dy = event.clientY - this.dragStartY;
      this.dragMoved = Math.max(this.dragMoved, Math.hypot(dx, dy));
      if (this.dragMoved > 4) {
        this.targetYaw = Math.max(-0.34, Math.min(0.34, this.dragStartYaw - dx * 0.0021));
        this.targetPitch = Math.max(-0.08, Math.min(0.16, this.dragStartPitch - dy * 0.0014));
        this.canvas.style.cursor = "grabbing";
        if (this.hoveredId) {
          this.hoveredId = null;
          this.cb.onHover?.(null, null, 0, 0);
        }
        return;
      }
    }

    const hit = this.pickAt(event.clientX, event.clientY);
    const interactiveHit = hit && hit !== "clerk" ? hit : null;
    this.canvas.style.cursor = interactiveHit ? "pointer" : this.state.reduceMotion ? "default" : "grab";
    if (interactiveHit !== this.hoveredId) {
      this.hoveredId = interactiveHit;
      if (interactiveHit) {
        const pt = this.projectLabelPos(interactiveHit);
        this.cb.onHover?.(interactiveHit, INTERACT_LABELS[interactiveHit], pt.x, pt.y);
      } else {
        this.cb.onHover?.(null, null, 0, 0);
      }
    } else if (interactiveHit) {
      const pt = this.projectLabelPos(interactiveHit);
      this.cb.onHover?.(interactiveHit, INTERACT_LABELS[interactiveHit], pt.x, pt.y);
    }
  };

  private onPointerUp = (event: PointerEvent) => {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    if (this.dragMoved <= 6) {
      const hit = this.pickAt(event.clientX, event.clientY);
      if (hit && hit !== "clerk") {
        this.cb.onInteract(hit);
      }
    }
    this.canvas.style.cursor = this.hoveredId ? "pointer" : this.state.reduceMotion ? "default" : "grab";
  };

  private onPointerLeave = () => {
    this.pointerNormX = 0;
    this.pointerNormY = 0;
    if (!this.dragging && this.hoveredId) {
      this.hoveredId = null;
      this.cb.onHover?.(null, null, 0, 0);
    }
  };

  private handleResize = () => {
    const parent = this.canvas.parentElement;
    if (!parent || this.disposed) return;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    const aspect = width / height;
    this.camera.aspect = aspect;

    // Continuous Safe-Zone Camera: guarantees full framing (left window edge + chalkboard + EggHero + Clerk + 3 cups + ivy)
    // across 1920x1080, 1280x800, 1024x831 (4:3), and mobile!
    const baseFovDeg = aspect < 1.1 ? 42 : 34;
    this.camera.fov = baseFovDeg;
    const tanHalfV = Math.tan((baseFovDeg * Math.PI) / 360);
    const safeHalfW = 2.95;
    const safeHalfH = 1.66;
    const distForW = safeHalfW / (tanHalfV * Math.max(aspect, 0.72)) + 0.52;
    const distForH = safeHalfH / tanHalfV + 0.18;
    this.dynamicBaseRadius = Math.max(5.25, Math.min(7.85, Math.max(distForW, distForH)));
    this.lookTarget.y = aspect < 1.45 ? 1.18 : 1.04;

    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  };

  private bindEvents() {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(this.handleResize);
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    window.addEventListener("resize", this.handleResize);
  }

  private updateCameraTransform() {
    const r = this.dynamicBaseRadius + this.zoomOffset;
    const x = Math.sin(this.yaw) * Math.cos(this.pitch) * r;
    const y = this.lookTarget.y + 0.30 + Math.sin(this.pitch) * r;
    const z = this.lookTarget.z + Math.cos(this.yaw) * Math.cos(this.pitch) * r;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.lookTarget);
  }

  private updateClerkExpression(now: number) {
    const isJoyful =
      this.state.phase === "pickup" ||
      this.state.phase === "collected" ||
      this.state.clerkEmotion === "serve";
    const isListening =
      this.state.listening ||
      this.state.thinking ||
      this.state.clerkEmotion === "listen";
    const isTalking = this.state.speaking || now < this.speakBurstUntil;

    if (isJoyful) {
      this.setClerkExpression("laugh");
      return;
    }

    // Natural periodic eye blink every 3.2 - 5.2 seconds when idle/listening
    if (!this.state.reduceMotion && !isTalking) {
      if (now >= this.nextBlinkAt && now < this.blinkUntil) {
        this.setClerkExpression("blink");
        return;
      }
      if (now >= this.blinkUntil && now >= this.nextBlinkAt) {
        this.blinkUntil = now + 135;
        this.nextBlinkAt = now + 3200 + Math.random() * 2200;
      }
    }

    if (isTalking) {
      // Lively lip-sync alternation while speaking or greeting
      const openMouth = Math.floor(now / 210) % 2 === 0;
      this.setClerkExpression(openMouth ? "speak" : "smile");
    } else if (isListening) {
      this.setClerkExpression("listen");
    } else {
      this.setClerkExpression("smile");
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const t = (now - this.startTime) * 0.001;
    const calm = this.state.reduceMotion;

    // Smooth camera orbit damping
    const lerpFactor = calm ? 1 : 0.09;
    this.yaw += (this.targetYaw - this.yaw) * lerpFactor;
    this.pitch += (this.targetPitch - this.pitch) * lerpFactor;
    this.zoomOffset += (this.targetZoomOffset - this.zoomOffset) * lerpFactor;
    this.updateCameraTransform();

    // Update lively clerk expression & natural blinking
    this.updateClerkExpression(now);

    if (!calm) {
      const isTalking = this.state.speaking || now < this.speakBurstUntil;
      if (this.clerkGroup && this.clerkModelRoot) {
        const breathe = Math.sin(t * 2.1) * 0.013;
        const talkBounce = isTalking ? Math.abs(Math.sin(t * 9.0)) * 0.022 : 0;
        this.clerkGroup.position.y = -0.02 + breathe + talkBounce;

        // Nintendo-style gentle attentive gaze tracking toward hovered prop or cursor
        const gazeYaw =
          this.hoveredId === "menu" || this.hoveredId === "egghero"
            ? -0.14
            : this.hoveredId === "pearl" || this.hoveredId === "jasmine" || this.hoveredId === "lemon"
              ? 0.14
              : this.pointerNormX * 0.085;
        const listenTilt = this.state.listening || this.state.clerkEmotion === "listen"
          ? -0.065
          : -gazeYaw * 0.28 + Math.sin(t * 0.9) * 0.02;

        this.clerkModelRoot.rotation.y += (gazeYaw - this.clerkModelRoot.rotation.y) * 0.075;
        this.clerkModelRoot.rotation.z += (listenTilt - this.clerkModelRoot.rotation.z) * 0.08;
      }

      if (this.reactionSparkle && this.reactionNote) {
        const showNote = isTalking;
        this.reactionNote.material.opacity += ((showNote ? 0.95 : 0) - this.reactionNote.material.opacity) * 0.12;
        this.reactionSparkle.material.opacity += ((showNote ? 0 : 0.88) - this.reactionSparkle.material.opacity) * 0.12;
        this.reactionSparkle.position.y = 2.02 + Math.sin(t * 2.6) * 0.035;
        this.reactionNote.position.y = 2.08 + Math.sin(t * 4.2) * 0.04;
      }
    }

    // Hover spring pop & cheerful idle sway on EggHero and cups
    for (const [id, entry] of this.interactGroups.entries()) {
      if (id === "clerk") continue;
      const isHovered = this.hoveredId === id;
      const isOrdered = this.state.orderedProducts.includes(id);
      const hoverLift = isHovered ? (id === "menu" ? 0.025 : 0.085) : 0;
      const idleBob = !calm && id === "egghero" ? Math.sin(t * 2.3) * 0.012 : 0;
      const orderedBob = !calm && isOrdered ? Math.abs(Math.sin(t * 3.0)) * 0.022 : 0;
      const targetY = entry.baseY + hoverLift + idleBob + orderedBob;
      entry.group.position.y += (targetY - entry.group.position.y) * 0.16;

      if (id === "egghero" && !calm) {
        entry.group.rotation.z = Math.sin(t * 1.6) * 0.035;
      }

      const targetScale = entry.baseScale * (isHovered ? 1.05 : 1);
      const nextS = entry.group.scale.x + (targetScale - entry.group.scale.x) * 0.16;
      entry.group.scale.set(nextS, nextS, nextS);
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.handleResize);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.scene.traverse((obj: any) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m: any) => m.dispose());
        else obj.material.dispose();
      }
    });
    this.loadedGlbs.forEach((glb) => glb.dispose());
    this.textures.forEach((tex) => tex.dispose());
    this.envRenderTarget?.dispose?.();
    this.renderer.dispose();
  }
}
