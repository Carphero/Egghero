import { useEffect, useRef, useState } from "react";
import * as THREE from "../lib/three.module.min.js";
import { loadGLB, type LoadedGLB } from "../lib/glb-loader";

const TEX_BASE = `${import.meta.env.BASE_URL}art/tea-shop-3d/`;
const MODEL_URL = `${import.meta.env.BASE_URL}models/clerk.glb`;

type ViewPreset = "counter" | "front" | "threeQuarter" | "back";

const PRESETS: Record<ViewPreset, { label: string; yaw: number; pitch: number; dist: number; targetY: number }> = {
  counter: { label: "吧台迎客视角", yaw: 0, pitch: 0.04, dist: 3.15, targetY: 1.18 },
  front: { label: "全身正面", yaw: 0, pitch: 0.02, dist: 3.85, targetY: 0.92 },
  threeQuarter: { label: "3/4 侧面立体", yaw: 0.58, pitch: 0.06, dist: 3.45, targetY: 1.05 },
  back: { label: "背面发髻与帽子", yaw: Math.PI - 0.25, pitch: 0.08, dist: 3.55, targetY: 1.05 },
};

export function ClerkStage1Preview({ onBack }: { onBack: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [preset, setPreset] = useState<ViewPreset>("counter");
  const [showCounter, setShowCounter] = useState(true);
  const [status, setStatus] = useState("正在加载 Blender 精修店员模型 (clerk.glb)…");
  const [error, setError] = useState("");
  const controlRef = useRef<{ setPreset: (p: ViewPreset) => void; setCounter: (v: boolean) => void } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    let loadedClerk: LoadedGLB | null = null;
    let rafId = 0;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#f7f2e7");

    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 30);

    // === 6-Light Morning Studio Rig (matching Morning.jpg warm-cool balance) ===
    // 1. Fresh morning hemisphere (ivory sky + soft honey-wood bounce)
    scene.add(new THREE.HemisphereLight("#fffdf8", "#e5c8a2", 1.15));

    // 2. Left morning window key light (primary sunlit direction + soft shadows)
    const sunKey = new THREE.DirectionalLight("#fff5e0", 1.35);
    sunKey.position.set(-3.8, 4.6, 3.4);
    sunKey.castShadow = true;
    sunKey.shadow.mapSize.set(1024, 1024);
    sunKey.shadow.camera.near = 1;
    sunKey.shadow.camera.far = 14;
    sunKey.shadow.camera.left = -2.4;
    sunKey.shadow.camera.right = 2.4;
    sunKey.shadow.camera.top = 2.8;
    sunKey.shadow.camera.bottom = -1.2;
    sunKey.shadow.bias = -0.0006;
    sunKey.shadow.radius = 4;
    scene.add(sunKey);

    // 3. Soft sky-blue cool shadow fill from left window
    const skyFill = new THREE.DirectionalLight("#cde9ff", 0.52);
    skyFill.position.set(-4.5, 1.8, 1.6);
    scene.add(skyFill);

    // 4. Warm lantern bounce from upper right
    const lanternLight = new THREE.PointLight("#ffe2a0", 0.72, 6.5, 1.6);
    lanternLight.position.set(1.8, 2.3, 0.9);
    scene.add(lanternLight);

    // 5. Gentle back rim light separating clerk silhouette cleanly from wall
    const rimLight = new THREE.DirectionalLight("#fff8eb", 0.65);
    rimLight.position.set(1.4, 2.5, -2.8);
    scene.add(rimLight);

    // 6. Subtle ivory plaster studio backdrop + honey-cherry wooden counter reference
    const loader = new THREE.TextureLoader();
    const wallTex = loader.load(TEX_BASE + "web/03-ivory-plaster.webp");
    wallTex.colorSpace = THREE.SRGBColorSpace;
    wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
    wallTex.repeat.set(3, 2);

    const woodTex = loader.load(TEX_BASE + "web/02-honey-cherry-wood.webp");
    woodTex.colorSpace = THREE.SRGBColorSpace;
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(2.2, 0.8);

    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 6),
      new THREE.MeshStandardMaterial({ map: wallTex, color: "#fffdf8", roughness: 0.96 }),
    );
    backWall.position.set(0, 1.8, -1.35);
    backWall.receiveShadow = true;
    scene.add(backWall);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: "#f2e7d4", roughness: 0.96 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Reference wooden counter bar (toggleable to inspect full body vs behind-counter look!)
    const counterGroup = new THREE.Group();
    const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, color: "#f3cea2", roughness: 0.86 });
    const topPlank = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.14, 0.92), woodMat);
    topPlank.position.set(0, 0.72, 0.78);
    topPlank.receiveShadow = true;
    topPlank.castShadow = true;
    counterGroup.add(topPlank);

    const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 5.2, 20), woodMat);
    lip.rotation.z = Math.PI / 2;
    lip.position.set(0, 0.72, 1.24);
    counterGroup.add(lip);

    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(5.12, 0.72, 0.8),
      new THREE.MeshStandardMaterial({ map: wallTex, color: "#f6eee0", roughness: 0.95 }),
    );
    skirt.position.set(0, 0.34, 0.76);
    counterGroup.add(skirt);
    scene.add(counterGroup);

    // Orbit camera state
    let yaw = PRESETS.counter.yaw;
    let pitch = PRESETS.counter.pitch;
    let dist = PRESETS.counter.dist;
    let targetY = PRESETS.counter.targetY;
    let tYaw = yaw;
    let tPitch = pitch;
    let tDist = dist;
    let tTargetY = targetY;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    controlRef.current = {
      setPreset: (p) => {
        const cfg = PRESETS[p];
        tYaw = cfg.yaw;
        tPitch = cfg.pitch;
        tDist = cfg.dist;
        tTargetY = cfg.targetY;
      },
      setCounter: (v) => {
        counterGroup.visible = v;
      },
    };

    const clerkPivot = new THREE.Group();
    scene.add(clerkPivot);

    void loadGLB(MODEL_URL, { matteClay: true, minRoughness: 0.88, shadows: true })
      .then((glb) => {
        if (disposed) {
          glb.dispose();
          return;
        }
        loadedClerk = glb;
        clerkPivot.add(glb.scene);
        setStatus(`Stage 1 店员独立验收 · ${glb.meshes.length} 网格 · 可拖拽 360° 旋转检查`);
      })
      .catch((err) => {
        if (!disposed) setError(String(err));
      });

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      tYaw -= dx * 0.008;
      tPitch = Math.max(-0.25, Math.min(0.45, tPitch + dy * 0.005));
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);

    const resize = () => {
      if (disposed || !canvas.parentElement) return;
      const w = Math.max(1, canvas.parentElement.clientWidth);
      const h = Math.max(1, canvas.parentElement.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    resize();

    const start = performance.now();
    const tick = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);
      const t = (performance.now() - start) * 0.001;
      yaw += (tYaw - yaw) * 0.1;
      pitch += (tPitch - pitch) * 0.1;
      dist += (tDist - dist) * 0.1;
      targetY += (tTargetY - targetY) * 0.1;

      camera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * dist,
        targetY + Math.sin(pitch) * dist,
        Math.cos(yaw) * Math.cos(pitch) * dist,
      );
      camera.lookAt(0, targetY, 0);

      // Gentle welcoming idle breathing
      clerkPivot.position.y = Math.sin(t * 2.0) * 0.008;
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      loadedClerk?.dispose();
      wallTex.dispose();
      woodTex.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <section
      style={{
        position: "relative",
        width: "100%",
        height: "100dvh",
        overflow: "hidden",
        background: "#f7f2e7",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: "100%", display: "block", cursor: "grab", touchAction: "none" }}
      />
      <header
        style={{
          position: "absolute",
          top: "1rem",
          left: "1rem",
          right: "1rem",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "0.5rem",
          pointerEvents: "none",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", pointerEvents: "auto" }}>
          <button type="button" onClick={onBack} style={{ borderRadius: "999px" }}>← 返回</button>
          <span
            style={{
              padding: "0.35rem 0.9rem",
              borderRadius: "999px",
              background: "rgba(255,253,246,0.92)",
              border: "1px solid #dec39c",
              color: "#4a311e",
              fontWeight: 700,
              fontSize: "0.9rem",
            }}
          >
            {error ? `加载失败：${error}` : status}
          </span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", pointerEvents: "auto" }}>
          {(Object.keys(PRESETS) as ViewPreset[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={preset === key}
              onClick={() => {
                setPreset(key);
                controlRef.current?.setPreset(key);
              }}
              style={{ borderRadius: "999px", fontSize: "0.85rem" }}
            >
              {PRESETS[key].label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={showCounter}
            onClick={() => {
              const next = !showCounter;
              setShowCounter(next);
              controlRef.current?.setCounter(next);
            }}
            style={{ borderRadius: "999px", fontSize: "0.85rem" }}
          >
            {showCounter ? "隐藏参考吧台" : "显示参考吧台"}
          </button>
        </div>
      </header>
    </section>
  );
}
