import * as THREE from './three.module.min.js';

const CUTOUT_BASE = '../art/papercraft/cutouts/';

/**
 * Handcrafted Three.js 3D Papercraft Pop-Up Storybook
 * - Seamless #F8EFDC warm cream paper ground (no dark wooden desk)
 * - Real silhouette shadows via customDepthMaterial + PCFSoftShadowMap
 * - 4 interactive scene buildings + hopping EggHero standee + gentle straight push-in
 */
export class PapercraftBook3D {
  constructor(canvas, labelRoot, callbacks) {
    this.canvas = canvas;
    this.labelRoot = labelRoot;
    this.cb = callbacks;

    this.reduceMotion = false;
    this.disposed = false;
    this.selectedScene = null;
    this.hoveredId = null;
    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    this.eggAnim = null;
    this.camAnim = null;
    this.interactables = [];
    this.sceneNodes = new Map();
    this.pinElements = new Map();
    this.allStandees = [];
    this.starLights = [];

    this._initScene();
    this._buildBookBase();
    this._buildVillageStandees();
    this._bindEvents();
    this._startLoop();
  }

  _initScene() {
    const w = window.innerWidth;
    const h = window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 80);
    this.defaultCamPos = new THREE.Vector3(0, 7.6, 11.4);
    this.defaultLookAt = new THREE.Vector3(0, 0.55, 0.15);
    this.currentLookAt = this.defaultLookAt.clone();
    this.camera.position.copy(this.defaultCamPos);
    this.camera.lookAt(this.currentLookAt);

    // Warm sunlit studio lighting for papercraft diorama
    const hemi = new THREE.HemisphereLight(0xfffaf0, 0xd8c3a0, 1.05);
    this.scene.add(hemi);

    const ambient = new THREE.AmbientLight(0xfff6e5, 0.35);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xfff2d6, 1.38);
    sun.position.set(-6.5, 11.5, 6.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 28;
    const d = 8.5;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xdce6ff, 0.38);
    fill.position.set(7, 5, -4);
    this.scene.add(fill);

    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    this.texLoader = new THREE.TextureLoader();
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
  }

  _loadTex(file) {
    const tex = this.texLoader.load(CUTOUT_BASE + file);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  _buildBookBase() {
    // Seamless invisible shadow-catcher floor matching #F8EFDC paper background
    const shadowCatcher = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 24),
      new THREE.ShadowMaterial({ color: 0x6b4b26, opacity: 0.14 })
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = -0.26;
    shadowCatcher.receiveShadow = true;
    this.worldGroup.add(shadowCatcher);

    // Hardcover book cloth binding (terracotta linen)
    const coverMat = new THREE.MeshStandardMaterial({
      color: 0xb95f3c,
      roughness: 0.88,
      metalness: 0.02,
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
      new THREE.MeshStandardMaterial({ color: 0x9c4b2d, roughness: 0.9 })
    );
    spine.position.set(0, -0.18, 0);
    spine.castShadow = true;
    this.worldGroup.add(spine);

    // Layered thick paper block stack
    const stackMat = new THREE.MeshStandardMaterial({ color: 0xf0e1c2, roughness: 0.95 });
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

    // Gently arched open watercolor paper spread with ground-plaza texture
    const pageGeo = new THREE.PlaneGeometry(10.05, 6.52, 48, 12);
    const pos = pageGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const ax = Math.abs(x) / 5.025;
      // Gentle dip at spine, soft paper pillow rise toward middle of each page
      const arch = Math.sin(ax * Math.PI) * 0.14 - (1 - Math.min(1, ax * 4)) * 0.06;
      pos.setZ(i, arch);
    }
    pageGeo.computeVertexNormals();

    const groundTex = this._loadTex('ground-plaza.webp');
    const pageMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    const pageMesh = new THREE.Mesh(pageGeo, pageMat);
    pageMesh.rotation.x = -Math.PI / 2;
    pageMesh.position.y = 0.08;
    pageMesh.receiveShadow = true;
    this.worldGroup.add(pageMesh);

    // Subtle book spine crease line
    const creaseMat = new THREE.MeshBasicMaterial({ color: 0x8f7450, transparent: true, opacity: 0.22 });
    const crease = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 6.5), creaseMat);
    crease.rotation.x = -Math.PI / 2;
    crease.position.set(0, 0.095, 0);
    this.worldGroup.add(crease);

    // Right-edge protruding cardstock index tabs (3 colors)
    const tabSpecs = [
      { id: 'tab-mood', label: '心情打卡', color: 0x7c996f, z: -1.45 },
      { id: 'tab-album', label: '邮票邮册', color: 0xde8542, z: -0.25 },
      { id: 'tab-flat', label: '平铺模式', color: 0xf0be4d, z: 0.95 },
    ];
    tabSpecs.forEach((tab) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.05, 0.95),
        new THREE.MeshStandardMaterial({ color: tab.color, roughness: 0.9 })
      );
      mesh.position.set(5.26, 0.02, tab.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { tabId: tab.id, label: tab.label };
      this.worldGroup.add(mesh);
      this.interactables.push(mesh);
    });
  }

  /**
   * Creates a thick 2.5D papercraft standee with:
   * - Real alpha-cutout shadow casting (customDepthMaterial)
   * - Warm cream cardstock thickness backing
   * - Cute triangular paper easel stand behind it
   */
  _createStandee({ file, width, height, x, z, rotY = 0, yOffset = 0.14, interactive = null, label = null, isPrimary = false, hasEasel = true }) {
    const group = new THREE.Group();
    group.position.set(x, yOffset, z);
    group.rotation.y = rotY;

    const tex = this._loadTex(file);
    const geo = new THREE.PlaneGeometry(width, height);
    const frontMat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.35,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.9,
      metalness: 0.0,
    });
    const front = new THREE.Mesh(geo, frontMat);
    front.position.y = height / 2;
    front.castShadow = true;
    front.receiveShadow = true;
    front.customDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: tex,
      alphaTest: 0.35,
    });
    group.add(front);

    // Subtle cardstock paper thickness backing (sits 0.045 behind front)
    const backMat = new THREE.MeshStandardMaterial({
      color: 0xf4e8ce,
      map: tex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.96,
    });
    backMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          if (sampledDiffuseColor.a < 0.35) discard;
          diffuseColor.rgb = vec3(0.95, 0.90, 0.80);
        #endif`
      );
    };
    const back = new THREE.Mesh(geo, backMat);
    back.position.set(0, height / 2, -0.045);
    group.add(back);

    // Little folded cardboard triangular prop easel behind the standee (skipped for open arches)
    if (hasEasel) {
      const easel = new THREE.Mesh(
        new THREE.PlaneGeometry(width * 0.24, height * 0.34),
        new THREE.MeshStandardMaterial({ color: 0xead8b5, roughness: 0.95, side: THREE.DoubleSide })
      );
      easel.position.set(0, height * 0.15, -height * 0.14);
      easel.rotation.x = 0.52;
      easel.castShadow = true;
      group.add(easel);
    }

    group.userData = {
      baseY: yOffset,
      height,
      width,
      interactive,
      frontMat,
    };

    if (interactive) {
      front.userData = { interactive };
      this.interactables.push(front);
      this.sceneNodes.set(interactive, group);
      if (label) {
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'scene-pin' + (isPrimary ? ' is-primary' : '');
        pin.innerHTML = `<span class="pin-dot"></span><span>${label}</span>`;
        pin.addEventListener('click', (e) => {
          e.stopPropagation();
          this.cb.onSelect(interactive);
        });
        pin.addEventListener('mouseenter', () => { this.hoveredId = interactive; });
        pin.addEventListener('mouseleave', () => { if (this.hoveredId === interactive) this.hoveredId = null; });
        this.labelRoot.appendChild(pin);
        this.pinElements.set(interactive, { el: pin, group, height });
      }
    }

    this.allStandees.push(group);
    this.worldGroup.add(group);
    return group;
  }

  _buildVillageStandees() {
    // 1. Background Archway with 3 hanging golden stars (no center easel blocking the arch opening!)
    this._createStandee({
      file: 'prop-arch.webp',
      width: 2.35,
      height: 1.98,
      x: 0,
      z: -2.18,
      rotY: 0,
      hasEasel: false,
    });

    // Subtle warm golden point lights near the archway stars
    const starGlow = new THREE.PointLight(0xffcb57, 0.55, 3.6);
    starGlow.position.set(0, 1.55, -1.7);
    this.worldGroup.add(starGlow);
    this.starLights.push(starGlow);

    // 2. Decorative trees & bushes framing the open book
    this._createStandee({ file: 'prop-tree.webp', width: 1.55, height: 1.84, x: -4.15, z: -2.1, rotY: 0.18 });
    this._createStandee({ file: 'prop-tree.webp', width: 1.45, height: 1.72, x: 4.15, z: -2.05, rotY: -0.2 });
    this._createStandee({ file: 'prop-bush.webp', width: 1.15, height: 0.81, x: -3.95, z: 2.3, rotY: 0.12 });
    this._createStandee({ file: 'prop-bush.webp', width: 1.12, height: 0.79, x: 3.95, z: 2.25, rotY: -0.14 });

    // 3. FOUR INTERACTIVE SCENE BUILDINGS (spaced cleanly for zero pin overlap)
    // A. Front-Left: Tea Shop Kiosk (Hero Scene 1)
    this._createStandee({
      file: 'tea-kiosk.webp',
      width: 2.1,
      height: 1.86,
      x: -3.02,
      z: 1.02,
      rotY: 0.26,
      interactive: 'tea-shop',
      label: '奶茶店 · 点单',
      isPrimary: true,
    });
    // Flower box in front of tea kiosk
    this._createStandee({ file: 'book-extra-02.webp', width: 0.76, height: 0.47, x: -2.02, z: 1.82, rotY: 0.22 });

    // Warm awning light on Tea Shop
    const teaLight = new THREE.PointLight(0xffc978, 0.6, 3.2);
    teaLight.position.set(-2.65, 1.15, 1.25);
    this.worldGroup.add(teaLight);

    // B. Back-Left: Park Gate (Hero Scene 2)
    this._createStandee({
      file: 'park-gate.png',
      width: 2.02,
      height: 1.55,
      x: -2.28,
      z: -1.55,
      rotY: 0.2,
      interactive: 'park-restroom',
      label: '公园 · 问洗手间',
    });

    // C. Back-Right: Bus Stop Shelter (Hero Scene 3)
    this._createStandee({
      file: 'bus-stop.png',
      width: 2.0,
      height: 1.52,
      x: 2.28,
      z: -1.52,
      rotY: -0.2,
      interactive: 'bus-route',
      label: '公交站 · 问路',
    });

    // D. Front-Right: Service Counter Cottage (Hero Scene 4)
    this._createStandee({
      file: 'library-cottage.webp',
      width: 2.04,
      height: 1.75,
      x: 3.04,
      z: 1.0,
      rotY: -0.26,
      interactive: 'service-counter',
      label: '社区办事窗口',
    });
    const cottageLight = new THREE.PointLight(0xffcf77, 0.52, 3.0);
    cottageLight.position.set(2.45, 1.1, 1.15);
    this.worldGroup.add(cottageLight);

    // 4. Center Plaza Protagonist: EggHero Standee (hops toward clicked building!)
    this.eggStandee = this._createStandee({
      file: 'egghero-standee.webp',
      width: 1.18,
      height: 1.05,
      x: 0,
      z: 0.55,
      rotY: 0,
      interactive: 'egghero',
      label: '蛋蛋伙伴',
    });
    this.eggHome = new THREE.Vector3(0, 0.14, 0.55);

    // 5. Functional Props: Sunflower Pot & Mini Mailbox (Mood Check-in)
    this._createStandee({
      file: 'prop-sunflower.webp',
      width: 0.68,
      height: 1.08,
      x: 1.28,
      z: 1.85,
      rotY: -0.15,
      interactive: 'mood',
      label: '今日心情',
    });
    this._createStandee({
      file: 'prop-mailbox.webp',
      width: 0.58,
      height: 0.9,
      x: 1.98,
      z: 2.02,
      rotY: -0.22,
      interactive: 'mood-mailbox',
    });

    // 6. Quiet desk-edge prop: Indigo wax crayon resting flat on cream paper outside right-bottom
    const crayonTex = this._loadTex('book-extra-03.webp');
    const crayon = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 0.36),
      new THREE.MeshStandardMaterial({ map: crayonTex, alphaTest: 0.35, roughness: 0.88 })
    );
    crayon.rotation.x = -Math.PI / 2;
    crayon.rotation.z = 0.24;
    crayon.position.set(4.15, -0.22, 4.12);
    crayon.castShadow = true;
    this.worldGroup.add(crayon);
  }

  _bindEvents() {
    this._onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    };
    this._onPointerMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.pointer.tx = nx;
      this.pointer.ty = ny;

      this.ndc.set(nx, ny);
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this.interactables, false);
      const hit = hits[0]?.object?.userData;
      this.hoveredId = hit?.interactive || hit?.tabId || null;
      this.canvas.style.cursor = this.hoveredId ? 'pointer' : 'default';
    };
    this._onClick = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const hits = this.raycaster.intersectObjects(this.interactables, false);
      const hit = hits[0]?.object?.userData;
      if (hit?.interactive) {
        this.cb.onSelect(hit.interactive);
      } else if (hit?.tabId) {
        this.cb.onTab(hit.tabId);
      }
    };

    window.addEventListener('resize', this._onResize);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('click', this._onClick);
  }

  setReduceMotion(val) {
    this.reduceMotion = val;
  }

  /**
   * Gently hops EggHero standee toward the selected building (Paper Mario style bounce)
   */
  focusScene(sceneId) {
    this.selectedScene = sceneId;
    for (const [id, item] of this.pinElements) {
      item.el.classList.toggle('is-dimmed', Boolean(sceneId && id !== sceneId));
    }
    const targetNode = sceneId ? this.sceneNodes.get(sceneId) : null;
    if (!targetNode || !this.eggStandee) return;

    const endPos = targetNode.position.clone().lerp(this.eggHome, 0.42);
    endPos.y = this.eggHome.y;

    if (this.reduceMotion) {
      this.eggStandee.position.copy(endPos);
      return;
    }

    this.eggAnim = {
      start: performance.now(),
      duration: 540,
      from: this.eggStandee.position.clone(),
      to: endPos,
    };
  }

  resetSelection() {
    this.selectedScene = null;
    for (const [, item] of this.pinElements) {
      item.el.classList.remove('is-dimmed');
    }
    if (this.eggStandee) {
      if (this.reduceMotion) {
        this.eggStandee.position.copy(this.eggHome);
      } else {
        this.eggAnim = {
          start: performance.now(),
          duration: 420,
          from: this.eggStandee.position.clone(),
          to: this.eggHome.clone(),
        };
      }
    }
  }

  /**
   * Step 2: Straight linear camera push-in toward building doorway (ZERO rotation)
   */
  pushIntoScene(sceneId, onDone) {
    const targetNode = this.sceneNodes.get(sceneId);
    if (!targetNode || this.reduceMotion) {
      onDone();
      return;
    }

    const focusPoint = new THREE.Vector3(
      targetNode.position.x,
      targetNode.position.y + targetNode.userData.height * 0.46,
      targetNode.position.z
    );
    // Compute straight-in camera destination right in front of the standee doorway
    const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), targetNode.rotation.y);
    const destCam = focusPoint.clone().addScaledVector(forward, 1.55).add(new THREE.Vector3(0, 0.12, 0));

    this.camAnim = {
      start: performance.now(),
      duration: 860,
      fromPos: this.camera.position.clone(),
      toPos: destCam,
      fromLook: this.currentLookAt.clone(),
      toLook: focusPoint,
      onDone,
    };
  }

  resetCamera() {
    this.camAnim = null;
    this.camera.position.copy(this.defaultCamPos);
    this.currentLookAt.copy(this.defaultLookAt);
    this.camera.lookAt(this.currentLookAt);
    this.resetSelection();
  }

  _updatePins() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const temp = new THREE.Vector3();
    for (const [id, item] of this.pinElements) {
      temp.set(item.group.position.x, item.group.position.y + item.height + 0.18, item.group.position.z);
      temp.project(this.camera);
      const sx = (temp.x * 0.5 + 0.5) * w;
      const sy = (-temp.y * 0.5 + 0.5) * h;
      item.el.style.left = `${sx.toFixed(1)}px`;
      item.el.style.top = `${sy.toFixed(1)}px`;
      item.el.classList.toggle('is-hovered', this.hoveredId === id);
      item.el.style.display = this.camAnim ? 'none' : 'inline-flex';
    }
  }

  _startLoop() {
    const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    const tick = (now) => {
      if (this.disposed) return;
      requestAnimationFrame(tick);
      if (document.hidden) return;

      // 1. Damped subtle pointer parallax (NEVER auto-rotates; disabled when reduceMotion)
      if (!this.reduceMotion && !this.camAnim) {
        this.pointer.x += (this.pointer.tx - this.pointer.x) * 0.06;
        this.pointer.y += (this.pointer.ty - this.pointer.y) * 0.06;
        this.worldGroup.rotation.y = this.pointer.x * 0.048;
        this.worldGroup.rotation.x = -this.pointer.y * 0.025;
      } else if (!this.camAnim) {
        this.worldGroup.rotation.y *= 0.88;
        this.worldGroup.rotation.x *= 0.88;
      }

      // 2. Gentle hover lift on interactive standees
      for (const [id, group] of this.sceneNodes) {
        const isHot = this.hoveredId === id || this.selectedScene === id;
        const targetY = group.userData.baseY + (isHot && !this.reduceMotion ? 0.13 : 0);
        group.position.y += (targetY - group.position.y) * 0.14;
      }

      // 3. EggHero gentle hop animation
      if (this.eggAnim && this.eggStandee) {
        const t = Math.min(1, (now - this.eggAnim.start) / this.eggAnim.duration);
        const e = easeInOutCubic(t);
        this.eggStandee.position.lerpVectors(this.eggAnim.from, this.eggAnim.to, e);
        this.eggStandee.position.y = this.eggHome.y + Math.sin(t * Math.PI * 2) * 0.18 * (1 - t * 0.3);
        if (t >= 1) {
          this.eggStandee.position.copy(this.eggAnim.to);
          this.eggAnim = null;
        }
      }

      // 4. Straight camera push-in transition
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

      this._updatePins();
      this.renderer.render(this.scene, this.camera);
    };

    requestAnimationFrame(tick);
  }
}
