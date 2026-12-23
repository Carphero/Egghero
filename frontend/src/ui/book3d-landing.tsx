import { useEffect, useRef, useState } from "react";
import {
  BOOK_SPREADS,
  cutoutUrl,
  EXPANSION_SCENES,
  SCENES,
  SCENE_ORDER,
  spaceArtUrl,
  type DifficultyId,
  type ExpansionSceneId,
  type LaunchPayload,
  type SceneId,
} from "../scenes-catalog";
import { PapercraftBook3D, type BookInteractId } from "./book3d-engine";
import type { View } from "./home";
import type { SketchBuddy } from "./sketchpad";
import "./book3d-landing.css";

interface Book3DLandingProps {
  reduceMotion: boolean;
  buddies: SketchBuddy[];
  activeBuddy?: SketchBuddy;
  onSelectBuddy: (buddy: SketchBuddy) => void;
  onNavigate: (view: View) => void;
  onEnterScene: (payload: LaunchPayload) => void;
}

type SnowFlake = {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  alpha: number;
  twinklePhase: number;
  twinkleSpeed: number;
  tint: "white" | "warm" | "cool";
  staticStar: boolean;
  luminous: boolean;
  sparkle: boolean;
};

function makeFlakeGlowSprite(coreColor: string, haloColor: string) {
  const s = 32;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, coreColor);
    g.addColorStop(0.28, haloColor);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }
  return c;
}

function makePinprickDotSprite(color: string) {
  const s = 12;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function makeStarSparkleSprite(coreColor: string, rayColor: string) {
  const s = 40;
  const half = s / 2;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d");
  if (ctx) {
    // Soft glowing center
    const g = ctx.createRadialGradient(half, half, 0, half, half, half * 0.72);
    g.addColorStop(0, coreColor);
    g.addColorStop(0.24, rayColor);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    // Delicate 4-point dreamy starlight rays
    ctx.save();
    ctx.translate(half, half);
    ctx.fillStyle = coreColor;
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, half * 0.88, 1.15, (i * Math.PI) / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  return c;
}

function isPlayableScene(id: BookInteractId): id is SceneId {
  return id in SCENES;
}

function isExpansionScene(id: BookInteractId): id is ExpansionSceneId {
  return id in EXPANSION_SCENES;
}

function getHoverCaption(
  id: BookInteractId | null,
  hoveredTab: number | null,
  buddyName?: string
): { title: string; hint: string } | null {
  if (hoveredTab !== null && BOOK_SPREADS[hoveredTab]) {
    const sp = BOOK_SPREADS[hoveredTab];
    return {
      title: `第 ${sp.index + 1} 页 · ${sp.title}`,
      hint: `${sp.subtitle} · 点击彩签翻到这一页`,
    };
  }
  if (!id) return null;
  if (id === "egghero") {
    return { title: "蛋蛋 EggHero", hint: "随时可以和我聊一聊 · 点击进入支持对话" };
  }
  if (id === "buddy") {
    return { title: buddyName || "画板小伙伴", hint: "你在魔法画板创作的伙伴 · 点击回到魔法画板" };
  }
  if (isPlayableScene(id)) {
    const meta = SCENES[id];
    return { title: meta.title, hint: `${meta.goal} · 点击进入` };
  }
  if (isExpansionScene(id)) {
    const meta = EXPANSION_SCENES[id];
    return { title: meta.title, hint: `${meta.goal} · 点击查看场景介绍` };
  }
  return null;
}

/**
 * Pure-Black Deep Space + Delicate Drifting Starlight-Snow + 3D-Shaded Moon/Mars + Plump Cloud Nav + 3D Magic Book
 */
export function Book3DLanding({
  reduceMotion,
  buddies,
  activeBuddy,
  onSelectBuddy,
  onNavigate,
  onEnterScene,
}: Book3DLandingProps) {
  const snowCanvasRef = useRef<HTMLCanvasElement>(null);
  const bookCanvasRef = useRef<HTMLCanvasElement>(null);
  const labelRootRef = useRef<HTMLDivElement>(null);
  const moonRef = useRef<HTMLDivElement>(null);
  const marsRef = useRef<HTMLDivElement>(null);
  const bookEngineRef = useRef<PapercraftBook3D | null>(null);

  const [flatMode, setFlatMode] = useState(false);
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [selectedScene, setSelectedScene] = useState<SceneId | null>(null);
  const [selectedExpansion, setSelectedExpansion] = useState<ExpansionSceneId | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<BookInteractId | null>(null);
  const [hoveredTab, setHoveredTab] = useState<number | null>(null);
  const [difficulty, setDifficulty] = useState<DifficultyId>("direct");
  const [dynamicAI, setDynamicAI] = useState(true);
  const [pushing, setPushing] = useState(false);
  const [warmFade, setWarmFade] = useState(false);

  const navRef = useRef(onNavigate);
  navRef.current = onNavigate;

  // 1. Luminous snowfield + deep-space pinprick stars + Opening Giant-Moon sweep + Moon/Mars parallax
  useEffect(() => {
    const canvas = snowCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const whiteGlow = makeFlakeGlowSprite("rgba(255,255,255,1)", "rgba(220,236,255,0.48)");
    const warmGlow = makeFlakeGlowSprite("rgba(255,250,232,1)", "rgba(255,216,142,0.52)");
    const coolGlow = makeFlakeGlowSprite("rgba(236,244,255,1)", "rgba(176,198,255,0.5)");
    const whiteDot = makePinprickDotSprite("#f8fbff");
    const warmDot = makePinprickDotSprite("#ffecc2");
    const coolDot = makePinprickDotSprite("#cadaff");
    const whiteSparkle = makeStarSparkleSprite("rgba(255,255,255,0.98)", "rgba(218,236,255,0.45)");
    const warmSparkle = makeStarSparkleSprite("rgba(255,246,214,0.98)", "rgba(255,210,126,0.48)");

    let raf = 0;
    let w = window.innerWidth;
    let h = window.innerHeight;
    let flakes: SnowFlake[] = [];
    const parallax = { x: 0, y: 0, tx: 0, ty: 0 };
    const introStart = performance.now();
    const introHold = 260;
    const introDuration = 1650;
    const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -9 * t));

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const total = Math.min(185, Math.max(110, Math.round((w * h) / 7800)));
      flakes = Array.from({ length: total }, (_, idx) => {
        const staticStar = idx < total * 0.54;
        const roll = Math.random();
        const tint: SnowFlake["tint"] = roll < 0.3 ? "warm" : roll < 0.5 ? "cool" : "white";
        const sparkle = Math.random() < (staticStar ? 0.14 : 0.12);
        const luminous = !staticStar && !sparkle && Math.random() < 0.52;
        return {
          x: Math.random() * w,
          y: Math.random() * h,
          r: sparkle
            ? 1.5 + Math.random() * 1.4
            : staticStar
              ? 0.4 + Math.random() * 0.85
              : luminous
                ? 1.15 + Math.random() * 1.15
                : 0.65 + Math.random() * 0.95,
          vy: staticStar ? 0 : 0.14 + Math.random() * 0.28,
          vx: staticStar ? 0 : (Math.random() - 0.5) * 0.16,
          alpha: sparkle
            ? 0.68 + Math.random() * 0.32
            : staticStar
              ? 0.18 + Math.random() * 0.54
              : luminous
                ? 0.62 + Math.random() * 0.38
                : 0.36 + Math.random() * 0.52,
          twinklePhase: Math.random() * Math.PI * 2,
          twinkleSpeed: sparkle ? 0.0022 + Math.random() * 0.0024 : 0.001 + Math.random() * 0.0014,
          tint,
          staticStar,
          luminous,
          sparkle,
        };
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      if (reduceMotion) return;
      parallax.tx = (e.clientX / Math.max(1, w)) * 2 - 1;
      parallax.ty = (e.clientY / Math.max(1, h)) * 2 - 1;
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const draw = (now: number) => {
      ctx.clearRect(0, 0, w, h);

      if (!reduceMotion) {
        parallax.x += (parallax.tx - parallax.x) * 0.045;
        parallax.y += (parallax.ty - parallax.y) * 0.045;

        // Cinematic Giant-Moon opening bloom: starts even larger behind the book,
        // then settles softly into a grand storybook Moon cradling the upper-left behind the book!
        const elapsed = now - introStart;
        const rawT = Math.max(0, Math.min(1, (elapsed - introHold) / introDuration));
        const introE = easeOutExpo(rawT);
        const remain = 1 - introE;

        if (moonRef.current) {
          const introScale = 1 + remain * 0.42;
          const introTx = remain * Math.min(w * 0.04, 52);
          const introTy = remain * Math.min(h * 0.06, 48);
          const mx = (-parallax.x * 12 * introE + introTx).toFixed(2);
          const my = (-parallax.y * 9 * introE + Math.sin(now * 0.00055) * 4 + introTy).toFixed(2);
          moonRef.current.style.transform = `translate3d(${mx}px, ${my}px, 0) scale(${introScale.toFixed(4)})`;
        }
        if (marsRef.current) {
          const marsScale = 1 + remain * 0.35;
          const rx = (-parallax.x * 5.5 * introE).toFixed(2);
          const ry = (-parallax.y * 4.5 * introE + Math.cos(now * 0.00048) * 3).toFixed(2);
          marsRef.current.style.transform = `translate3d(${rx}px, ${ry}px, 0) scale(${marsScale.toFixed(4)})`;
        }
      } else {
        if (moonRef.current) moonRef.current.style.transform = "translate3d(0,0,0) scale(1)";
        if (marsRef.current) marsRef.current.style.transform = "translate3d(0,0,0) scale(1)";
      }

      for (const f of flakes) {
        if (!reduceMotion && !f.staticStar) {
          f.y += f.vy;
          f.x += f.vx + Math.sin(now * 0.00055 + f.twinklePhase) * 0.08;
          if (f.y > h + 10) {
            f.y = -10;
            f.x = Math.random() * w;
          }
          if (f.x < -10) f.x = w + 10;
          if (f.x > w + 10) f.x = -10;
        }
        const wave = reduceMotion ? 1 : 0.5 + 0.5 * Math.sin(now * f.twinkleSpeed + f.twinklePhase);
        const twinkle = reduceMotion ? 1 : f.sparkle ? 0.16 + 0.84 * wave * wave : 0.55 + 0.45 * wave;
        const a = Math.min(1, f.alpha * twinkle);

        if (f.sparkle) {
          const starSize = f.r * (5.2 + 3.4 * wave);
          const sprite = f.tint === "warm" ? warmSparkle : whiteSparkle;
          ctx.globalAlpha = a;
          ctx.drawImage(sprite, f.x - starSize / 2, f.y - starSize / 2, starSize, starSize);
          ctx.globalAlpha = 1;
        } else if (f.luminous) {
          const glowSize = f.r * 5.8;
          const sprite = f.tint === "warm" ? warmGlow : f.tint === "cool" ? coolGlow : whiteGlow;
          ctx.globalAlpha = a;
          ctx.drawImage(sprite, f.x - glowSize / 2, f.y - glowSize / 2, glowSize, glowSize);
          ctx.globalAlpha = 1;
        } else {
          const dotSize = f.r * 2.9;
          const dotSprite = f.tint === "warm" ? warmDot : f.tint === "cool" ? coolDot : whiteDot;
          ctx.globalAlpha = a;
          ctx.drawImage(dotSprite, f.x - dotSize / 2, f.y - dotSize / 2, dotSize, dotSize);
        }
      }
      ctx.globalAlpha = 1;
      if (!reduceMotion) {
        raf = requestAnimationFrame(draw);
      }
    };

    draw(performance.now());

    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, [reduceMotion]);

  // 2. Mount Three.js 3D Papercraft Storybook
  useEffect(() => {
    if (flatMode) return;
    const canvas = bookCanvasRef.current;
    const labelRoot = labelRootRef.current;
    if (!canvas || !labelRoot) return;

    const handleInteract = (id: BookInteractId) => {
      if (id === "egghero") {
        navRef.current("chat");
        return;
      }
      if (id === "buddy") {
        navRef.current("sketch");
        return;
      }
      if (isPlayableScene(id)) {
        const meta = SCENES[id];
        setSelectedExpansion(null);
        setSelectedScene(id);
        setDifficulty(meta.defaultDifficulty);
        bookEngineRef.current?.focusScene(id);
        return;
      }
      if (isExpansionScene(id)) {
        setSelectedScene(null);
        setSelectedExpansion(id);
        bookEngineRef.current?.focusScene(id);
      }
    };

    const engine = new PapercraftBook3D(
      canvas,
      labelRoot,
      {
        onSelect: handleInteract,
        onHover: (id) => setHoveredTarget(id),
        onHoverTab: (idx) => setHoveredTab(idx),
        onSpreadChange: (idx) => setSpreadIndex(idx),
      },
      reduceMotion
    );
    bookEngineRef.current = engine;
    if (activeBuddy) {
      engine.setUserBuddy(activeBuddy);
    }

    return () => {
      engine.dispose();
      bookEngineRef.current = null;
    };
  }, [flatMode]);

  useEffect(() => {
    bookEngineRef.current?.setReduceMotion(reduceMotion);
  }, [reduceMotion]);

  useEffect(() => {
    bookEngineRef.current?.setUserBuddy(activeBuddy);
  }, [activeBuddy, flatMode]);

  // Keyboard ArrowLeft / ArrowRight page flip (when no dialog is open)
  useEffect(() => {
    if (flatMode || selectedScene || selectedExpansion || pushing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        bookEngineRef.current?.flipToSpread(spreadIndex + 1);
      } else if (e.key === "ArrowLeft") {
        bookEngineRef.current?.flipToSpread(spreadIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flatMode, selectedScene, selectedExpansion, pushing, spreadIndex]);

  function turnPage(next: number) {
    if (selectedScene || selectedExpansion || pushing) return;
    bookEngineRef.current?.flipToSpread(next);
  }

  function openPreview(id: SceneId) {
    const meta = SCENES[id];
    setSelectedExpansion(null);
    setSelectedScene(id);
    setDifficulty(meta.defaultDifficulty);
    bookEngineRef.current?.focusScene(id);
  }

  function closePreview() {
    if (pushing) return;
    setSelectedScene(null);
    setSelectedExpansion(null);
    bookEngineRef.current?.resetSelection();
  }

  function launchScene(skipAnimation: boolean) {
    if (!selectedScene || pushing) return;
    const payload: LaunchPayload = {
      scene: selectedScene,
      difficulty,
      dynamic: dynamicAI,
      autoEnter: true,
    };

    if (skipAnimation || reduceMotion || flatMode || !bookEngineRef.current) {
      onEnterScene(payload);
      return;
    }

    setPushing(true);
    bookEngineRef.current.pushIntoScene(selectedScene, () => {
      setWarmFade(true);
      window.setTimeout(() => {
        onEnterScene(payload);
      }, 280);
    });
  }

  const activeMeta = selectedScene ? SCENES[selectedScene] : null;
  const activeExpansion = selectedExpansion ? EXPANSION_SCENES[selectedExpansion] : null;
  const currentSpreadMeta = BOOK_SPREADS[spreadIndex] ?? BOOK_SPREADS[0];
  const hoverCaption =
    !selectedScene && !selectedExpansion && !pushing
      ? getHoverCaption(hoveredTarget, hoveredTab, activeBuddy?.name)
      : null;

  return (
    <section
      className={"space-book-root" + (reduceMotion ? " is-reduced-motion" : "") + (pushing ? " is-pushing" : "")}
      aria-label="EggHero 星空立体魔法书"
    >
      <h1 id="title" className="visually-hidden">
        EggHero 蛋蛋 · 星空立体魔法书
      </h1>

      {/* Layer 1: Pure black deep space + subtle cosmic nebula wisps + drifting starlight-snow */}
      <div className="space-nebula-whisper" aria-hidden="true" />
      <canvas ref={snowCanvasRef} className="space-snow-canvas" aria-hidden="true" />

      {/* Layer 2: Pandora-scale Giant Moon (left-back) + small distant Mars (upper-right) */}
      <div className="space-celestials" aria-hidden="true">
        <div ref={moonRef} className="celestial-orb space-moon-orb">
          <img src={spaceArtUrl("moon-crater.webp")} alt="" loading="eager" />
        </div>
        <div ref={marsRef} className="celestial-orb space-mars-orb">
          <img src={spaceArtUrl("mars-crater.webp")} alt="" loading="eager" />
        </div>
        <div className="space-book-halo" />
      </div>

      {/* Layer 3: Plump Arched Watercolor Cloud Navigation (soft text beneath each cloud; ZERO hover box!) */}
      <nav className="space-cloud-nav" aria-label="主要功能入口">
        <button
          type="button"
          className="cloud-nav-item is-sketch"
          onClick={() => onNavigate("sketch")}
        >
          <img src={`${spaceArtUrl("nav-cloud-sketch.webp")}?v=2`} alt="" />
          <span>魔法画板</span>
        </button>

        <button
          type="button"
          className="cloud-nav-item is-chat"
          onClick={() => onNavigate("chat")}
        >
          <img src={`${spaceArtUrl("nav-cloud-chat.webp")}?v=2`} alt="" />
          <span>支持对话</span>
        </button>

        <button
          type="button"
          className="cloud-nav-item is-settings"
          onClick={() => onNavigate("settings")}
        >
          <img src={`${spaceArtUrl("nav-cloud-settings.webp")}?v=2`} alt="" />
          <span>设置</span>
        </button>
      </nav>

      {/* Layer 4: Real Three.js 3D Pop-Up Storybook OR 2D Flat Fallback */}
      {!flatMode ? (
        <div className="space-book3d-stage">
          <canvas ref={bookCanvasRef} className="space-book3d-canvas" aria-label="3D 立体纸艺魔法书" />
          <div ref={labelRootRef} className="space-book3d-pins" />

          {/* Frameless starlight left/right page-turn chevrons */}
          {spreadIndex > 0 && !selectedScene && !selectedExpansion && !pushing && (
            <button
              type="button"
              className="space-page-arrow is-prev"
              aria-label={`翻到上一页：${BOOK_SPREADS[spreadIndex - 1].title}`}
              title={`上一页 · ${BOOK_SPREADS[spreadIndex - 1].title}`}
              onClick={() => turnPage(spreadIndex - 1)}
            >
              <span className="arrow-glyph" aria-hidden="true">‹</span>
              <span className="arrow-label">上一页</span>
            </button>
          )}
          {spreadIndex < BOOK_SPREADS.length - 1 && !selectedScene && !selectedExpansion && !pushing && (
            <button
              type="button"
              className="space-page-arrow is-next"
              aria-label={`翻到下一页：${BOOK_SPREADS[spreadIndex + 1].title}`}
              title={`下一页 · ${BOOK_SPREADS[spreadIndex + 1].title}`}
              onClick={() => turnPage(spreadIndex + 1)}
            >
              <span className="arrow-glyph" aria-hidden="true">›</span>
              <span className="arrow-label">翻下一页</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-flat-stage">
          <div className="space-flat-head">
            <h2>选择想练习的场景</h2>
            <p>4 个场景均已就绪，点击任意卡片即可走进现场。</p>
          </div>
          <div className="space-flat-grid">
            {SCENE_ORDER.map((id) => {
              const s = SCENES[id];
              return (
                <button
                  key={id}
                  type="button"
                  className="space-flat-card"
                  onClick={() => openPreview(id)}
                >
                  <img src={cutoutUrl(s.thumb)} alt="" />
                  <strong>{s.title}</strong>
                  <small>{s.goal}</small>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom black-space starlight whisper caption (shows hover detail OR quiet page indicator) */}
      <div
        className={"space-hover-caption is-visible" + (hoverCaption ? " is-active-hover" : " is-chapter-idle")}
        aria-live="polite"
      >
        {hoverCaption ? (
          <>
            <span className="caption-star" aria-hidden="true">✦</span>
            <strong>{hoverCaption.title}</strong>
            <span className="caption-sep" aria-hidden="true">·</span>
            <span>{hoverCaption.hint}</span>
          </>
        ) : !flatMode && !selectedScene && !selectedExpansion && !pushing ? (
          <>
            <span className="caption-star" aria-hidden="true">✦</span>
            <strong>第 {spreadIndex + 1} / {BOOK_SPREADS.length} 页 · {currentSpreadMeta.title}</strong>
            <span className="caption-sep" aria-hidden="true">·</span>
            <span>点右侧彩色纸签或左右箭头翻页</span>
          </>
        ) : null}
      </div>

      {/* Subtle bottom-right utility corner */}
      <footer className="space-book-dock" aria-label="魔法书辅助工具">
        {buddies.length > 0 && (
          <div className="space-buddy-strip" aria-label="我的画板小伙伴">
            {buddies.map((b) => (
              <button
                key={b.imageDataUrl}
                type="button"
                className={"space-buddy-chip" + (activeBuddy?.imageDataUrl === b.imageDataUrl ? " is-active" : "")}
                onClick={() => onSelectBuddy(b)}
                title={`让 ${b.name} 站到魔法书上`}
              >
                <img src={b.imageDataUrl} alt="" />
                <span>{b.name}</span>
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          className="space-dock-toggle"
          onClick={() => {
            setSelectedScene(null);
            setFlatMode((v) => !v);
          }}
        >
          {flatMode ? "返回 3D 魔法书" : "2D 视图"}
        </button>
      </footer>

      {/* Step 1: Warm Tonal Scene Preview Card */}
      {activeMeta && !pushing && (
        <div className="space-preview-backdrop" onClick={closePreview}>
          <aside
            className="space-preview-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="space-preview-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-preview-head">
              <img src={cutoutUrl(activeMeta.thumb)} alt="" />
              <div>
                <span className="space-preview-role">
                  对手角色：{activeMeta.roleFor ? activeMeta.roleFor(difficulty) : activeMeta.role}
                </span>
                <h2 id="space-preview-title">{activeMeta.title}</h2>
                <p>{activeMeta.goal}</p>
              </div>
              <button type="button" className="space-preview-close" aria-label="关闭" onClick={closePreview}>
                ✕
              </button>
            </div>

            <div className="space-preview-diffs" role="radiogroup" aria-label="选择回应节奏与难度">
              {activeMeta.difficulties.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={difficulty === opt.id}
                  className={
                    "space-diff-pill" +
                    (difficulty === opt.id ? " is-active" : "") +
                    (opt.friction ? " is-friction" : "")
                  }
                  onClick={() => setDifficulty(opt.id)}
                >
                  <strong>{opt.label}</strong>
                  <small>{opt.desc}</small>
                </button>
              ))}
            </div>

            <label className="space-preview-consent">
              <input
                type="checkbox"
                checked={dynamicAI}
                onChange={(e) => setDynamicAI(e.target.checked)}
              />
              <span>开启华为云 AgentArts 角色实时扮演（你的对话会发往云端服务；取消则走本地练习）</span>
            </label>

            <div className="space-preview-actions">
              <button
                type="button"
                className="space-enter-primary"
                onClick={() => launchScene(false)}
              >
                {activeMeta.cta} →
              </button>
              <button
                type="button"
                className="space-enter-skip"
                onClick={() => launchScene(true)}
              >
                跳过推门直接进入
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Expansion Scene Storybook Preview Card (Spread 1 & 2) */}
      {activeExpansion && !pushing && (
        <div className="space-preview-backdrop" onClick={closePreview}>
          <aside
            className="space-preview-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="space-expansion-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-preview-head">
              {activeExpansion.cutoutFile ? (
                <img src={cutoutUrl(activeExpansion.cutoutFile)} alt="" />
              ) : (
                <div
                  className="expansion-badge-emblem"
                  style={{ background: activeExpansion.roofColor }}
                  aria-hidden="true"
                >
                  {activeExpansion.icon}
                </div>
              )}
              <div>
                <span className="space-preview-role">
                  拓展章节 · 对手角色：{activeExpansion.role}
                </span>
                <h2 id="space-expansion-title">{activeExpansion.title}</h2>
                <p>{activeExpansion.goal}</p>
              </div>
              <button type="button" className="space-preview-close" aria-label="关闭" onClick={closePreview}>
                ✕
              </button>
            </div>

            <div className="space-preview-consent" style={{ cursor: "default" }}>
              <span>
                ✨ 该场景的完整 2D 立体现场正在打磨中；现在就可以直接和蛋蛋用语音或文字预先演练这个情境，或翻回第 1 页体验已上线的 4 个完整互动场景。
              </span>
            </div>

            <div className="space-preview-actions">
              <button
                type="button"
                className="space-enter-primary"
                onClick={() => {
                  closePreview();
                  onNavigate("chat");
                }}
              >
                先和蛋蛋聊练这个场景 →
              </button>
              <button
                type="button"
                className="space-enter-skip"
                onClick={() => {
                  closePreview();
                  turnPage(0);
                }}
              >
                翻回第 1 页可玩场景
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Step 3: Warm cream paper cross-dissolve veil */}
      <div className={"space-warm-veil" + (warmFade ? " is-visible" : "")} aria-hidden="true" />
    </section>
  );
}
