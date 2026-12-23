import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Notice, paperArt } from "./common";
import "./sketchpad.css";

export type SketchMotion = "bounce" | "wiggle" | "float" | "wave";

export type SketchBuddy = {
  imageDataUrl: string;
  name: string;
  greeting: string;
  motion: SketchMotion;
  mood: string;
  mode: "vision" | "mock";
};

const CRAYON_COLORS = [
  { name: "靛蓝", value: "#2D3F98" },
  { name: "暖橘", value: "#DE8542" },
  { name: "星光金", value: "#E8A825" },
  { name: "鼠尾草绿", value: "#5B8A62" },
  { name: "莓果红", value: "#C85A53" },
  { name: "炭墨", value: "#272E50" },
] as const;

const BRUSH_SIZES = [
  { label: "细", size: 5 },
  { label: "中", size: 10 },
  { label: "粗", size: 17 },
] as const;

const MOTIONS: readonly SketchMotion[] = ["bounce", "wiggle", "float", "wave"];

const MOTION_REACTIONS: Record<SketchMotion, { label: string; line: string }> = {
  bounce: { label: "蹦蹦跳", line: "我蹦起来给你打气！今天一步一步慢慢来就好。" },
  wiggle: { label: "摇摇摆", line: "左右晃一晃，紧张的时候也可以深呼吸一下。" },
  float: { label: "轻轻飘", line: "像小云朵一样稳稳飘在你身边，不着急。" },
  wave: { label: "挥挥手", line: "挥挥手！准备好就带我一起去场景预演吧。" },
};

// Fixed deterministic star positions so the opening night sky renders cleanly without jitter
const STAR_SEEDS = [
  [8, 14, 3, 0], [16, 28, 4, 0.4], [24, 12, 2.5, 0.9], [31, 42, 3.5, 0.2],
  [41, 18, 4, 1.1], [49, 8, 3, 0.5], [58, 25, 4.5, 0.8], [67, 15, 2.5, 1.4],
  [75, 32, 3.5, 0.3], [84, 18, 4, 1.0], [91, 29, 3, 0.6], [12, 62, 3, 1.2],
  [22, 74, 4, 0.1], [35, 68, 2.5, 0.7], [46, 80, 3.5, 1.5], [62, 72, 4, 0.4],
  [73, 60, 3, 0.9], [86, 76, 3.5, 0.2], [93, 55, 2.5, 1.1], [53, 52, 3, 0.6],
] as const;

const CANVAS_W = 880;
const CANVAS_H = 550;

const cutout = (file: string) => `${import.meta.env.BASE_URL}art/papercraft/cutouts/${file}`;

export function MagicSketchpad({
  reduceMotion,
  activeBuddy,
  onBuddyCreated,
  onBringToRehearsal,
  onReturnToBook,
}: {
  reduceMotion: boolean;
  activeBuddy?: SketchBuddy;
  onBuddyCreated: (buddy: SketchBuddy) => void;
  onBringToRehearsal: (buddy: SketchBuddy) => void;
  onReturnToBook: (buddy?: SketchBuddy) => void;
}) {
  const [introPhase, setIntroPhase] = useState<"starfield" | "melting" | "ready">(() =>
    reduceMotion ? "ready" : "starfield",
  );
  const [color, setColor] = useState<string>(CRAYON_COLORS[0].value);
  const [brushSize, setBrushSize] = useState<number>(BRUSH_SIZES[1].size);
  const [eraser, setEraser] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);
  const [usedColors, setUsedColors] = useState<string[]>([]);
  const [undoDepth, setUndoDepth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [puppet, setPuppet] = useState<SketchBuddy | undefined>(activeBuddy);
  const [bubbleLine, setBubbleLine] = useState<string>(activeBuddy?.greeting ?? "");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const lastPoint = useRef<{ x: number; y: number } | null>(null);
  const history = useRef<ImageData[]>([]);
  const introTimers = useRef<number[]>([]);

  function clearIntroTimers() {
    introTimers.current.forEach((id) => window.clearTimeout(id));
    introTimers.current = [];
  }

  function playIntro() {
    clearIntroTimers();
    if (reduceMotion) {
      setIntroPhase("ready");
      return;
    }
    setIntroPhase("starfield");
    const t1 = window.setTimeout(() => setIntroPhase("melting"), 950);
    const t2 = window.setTimeout(() => setIntroPhase("ready"), 1850);
    introTimers.current = [t1, t2];
  }

  useEffect(() => {
    if (reduceMotion) {
      clearIntroTimers();
      setIntroPhase("ready");
      return;
    }
    playIntro();
    return clearIntroTimers;
  }, [reduceMotion]);

  function getPoint(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((event.clientY - rect.top) / rect.height) * CANVAS_H,
    };
  }

  function pushSnapshot() {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    history.current.push(ctx.getImageData(0, 0, CANVAS_W, CANVAS_H));
    if (history.current.length > 30) history.current.shift();
    setUndoDepth(history.current.length);
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(event.pointerId);
    pushSnapshot();
    const pt = getPoint(event);
    drawing.current = true;
    lastPoint.current = pt;
    setNotice("");

    ctx.save();
    ctx.globalCompositeOperation = eraser ? "destination-out" : "source-over";
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, (eraser ? brushSize * 1.4 : brushSize) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    setStrokeCount((c) => c + 1);
    if (!eraser) {
      setUsedColors((prev) => (prev.includes(color) ? prev : [...prev, color]));
    }
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || !lastPoint.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const pt = getPoint(event);
    ctx.save();
    ctx.globalCompositeOperation = eraser ? "destination-out" : "source-over";
    ctx.strokeStyle = color;
    ctx.lineWidth = eraser ? brushSize * 1.6 : brushSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(lastPoint.current.x, lastPoint.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
    lastPoint.current = pt;
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    drawing.current = false;
    lastPoint.current = null;
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) {
      canvasRef.current.releasePointerCapture(event.pointerId);
    }
  }

  function handleUndo() {
    const ctx = canvasRef.current?.getContext("2d");
    const snap = history.current.pop();
    if (!ctx || !snap) return;
    ctx.putImageData(snap, 0, 0);
    setUndoDepth(history.current.length);
    setStrokeCount((c) => Math.max(0, c - 1));
  }

  function handleClear() {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    pushSnapshot();
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    setStrokeCount(0);
    setUsedColors([]);
    setNotice("");
  }

  async function handleAnimate() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (strokeCount === 0) {
      setNotice("先在纸面上随手画几笔吧——哪怕一个圆圈或一颗星星也可以动起来。");
      return;
    }
    setBusy(true);
    setNotice("");
    const dataUrl = canvas.toDataURL("image/png");
    try {
      const response = await fetch("/api/sketch/animate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: dataUrl,
          stroke_count: strokeCount,
          colors: usedColors,
        }),
      });
      if (!response.ok) throw new Error("sketch_animate_failed");
      const data = await response.json();
      const nextBuddy: SketchBuddy = {
        imageDataUrl: dataUrl,
        name: data.name,
        greeting: data.greeting,
        motion: data.motion,
        mood: data.mood,
        mode: data.mode,
      };
      setPuppet(nextBuddy);
      setBubbleLine(nextBuddy.greeting);
      onBuddyCreated(nextBuddy);
    } catch {
      setNotice("唤醒纸偶时网络晃了一下，可以再点一次「让它动起来」。");
    } finally {
      setBusy(false);
    }
  }

  function handlePuppetTap() {
    if (!puppet) return;
    const nextIdx = (MOTIONS.indexOf(puppet.motion) + 1) % MOTIONS.length;
    const nextMotion = MOTIONS[nextIdx];
    const updated: SketchBuddy = { ...puppet, motion: nextMotion };
    setPuppet(updated);
    setBubbleLine(MOTION_REACTIONS[nextMotion].line);
    onBuddyCreated(updated);
  }

  return (
    <section className="sketchpad-shell" aria-labelledby="title">
      {introPhase !== "ready" && (
        <div
          className={"starfield-curtain" + (introPhase === "melting" ? " is-melting" : "")}
          role="status"
          aria-live="polite"
        >
          <div className="starfield-stars" aria-hidden="true">
            {STAR_SEEDS.map(([left, top, size, delay], index) => (
              <span
                key={index}
                className="star-dot"
                style={{
                  left: `${left}%`,
                  top: `${top}%`,
                  width: `${size}px`,
                  height: `${size}px`,
                  animationDelay: `${delay}s`,
                }}
              />
            ))}
          </div>
          <div className="starfield-copy">
            <img src={cutout("egghero-standee.webp")} alt="EggHero 蛋蛋在星空中迎接你" />
            <h2>蛋蛋带你把星星落进画纸里</h2>
            <p>正在融化为暖纸画板…</p>
            <button
              type="button"
              className="starfield-skip"
              onClick={() => {
                clearIntroTimers();
                setIntroPhase("ready");
              }}
            >
              跳过开场
            </button>
          </div>
        </div>
      )}

      <header className="sketchpad-head">
        <div>
          <h1 id="title">魔法画板</h1>
          <p>用蜡笔随手画一个属于你的小伙伴，让它像纸偶一样动起来，陪你一起去场景预演。</p>
        </div>
        <div className="sketchpad-head-actions">
          {!reduceMotion && (
            <button type="button" className="storybook-chip-btn" onClick={playIntro}>
              ✦ 重播开场星空
            </button>
          )}
        </div>
      </header>

      <div className="sketchpad-egghero-guide" aria-label="蛋蛋引导提示">
        <img src={cutout("egghero-standee.webp")} alt="EggHero 蛋蛋" />
        <div>
          <strong>EggHero 蛋蛋陪你画</strong>
          <p>{puppet ? `「${puppet.name}」已经醒来啦！点右边按钮，就能把它立进魔法书页里一起去预演。` : "不用画得很像，随手画个圆圆的小人、云朵或小猫，点「让它动起来」它就会活过来！"}</p>
        </div>
      </div>

      <div className="sketchpad-grid">
        {/* Left: Crayon Drawing Canvas */}
        <div className="canvas-card">
          <div className="canvas-toolbar">
            <div className="crayon-palette" role="group" aria-label="蜡笔颜色">
              {CRAYON_COLORS.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  className="crayon-swatch"
                  title={swatch.name}
                  aria-label={`颜色：${swatch.name}`}
                  aria-pressed={!eraser && color === swatch.value}
                  style={{ backgroundColor: swatch.value }}
                  onClick={() => {
                    setEraser(false);
                    setColor(swatch.value);
                  }}
                />
              ))}
            </div>
            <div className="brush-tools" role="group" aria-label="画笔工具">
              {BRUSH_SIZES.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  aria-pressed={!eraser && brushSize === item.size}
                  onClick={() => {
                    setEraser(false);
                    setBrushSize(item.size);
                  }}
                >
                  {item.label}笔
                </button>
              ))}
              <button
                type="button"
                aria-pressed={eraser}
                onClick={() => setEraser((v) => !v)}
              >
                橡皮
              </button>
              <button type="button" disabled={undoDepth === 0} onClick={handleUndo}>
                撤销
              </button>
              <button type="button" disabled={strokeCount === 0} onClick={handleClear}>
                清空
              </button>
            </div>
          </div>

          <div className={"canvas-paper-mat" + (eraser ? " is-eraser" : "")}>
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              aria-label="魔法画板画布，可以用鼠标或手指绘画"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
            {strokeCount === 0 && (
              <div className="canvas-hint">
                在这里画一只小猫、一朵云，或任何你想带着出门的小图案…
              </div>
            )}
          </div>

          <div className="canvas-footer">
            <small>画布背景自动保持透明，唤醒后保留你的真实手绘笔触。</small>
            <button
              type="button"
              className="animate-cta"
              disabled={busy}
              onClick={() => void handleAnimate()}
            >
              {busy ? "正在唤醒纸偶…" : "✦ 让它动起来"}
            </button>
          </div>
          {notice && <Notice>{notice}</Notice>}
        </div>

        {/* Right: Paper Puppet Companion Preview */}
        <aside className="puppet-stage-card" aria-label="纸偶小伙伴舞台">
          <div className="puppet-stage-head">
            <h2>你的纸偶小伙伴</h2>
            {puppet && (
              <span className={"papercraft-mode-badge" + (puppet.mode === "vision" ? " is-cloud" : " is-direct")}>
                ● {puppet.mode === "vision" ? "视觉模型识别" : "本地灵感模式"}
              </span>
            )}
          </div>

          <div className="puppet-arena">
            {puppet ? (
              <button
                type="button"
                className="puppet-figure-btn"
                onClick={handlePuppetTap}
                title="点击换一个动作"
                aria-label={`点击与${puppet.name}互动换动作`}
              >
                <img
                  className={"puppet-figure-img" + (reduceMotion ? "" : ` puppet-motion-${puppet.motion}`)}
                  src={puppet.imageDataUrl}
                  alt={puppet.name}
                />
                <span className="puppet-shadow" aria-hidden="true" />
              </button>
            ) : (
              <div className="puppet-empty">
                <img src={paperArt("egg")} alt="" />
                <p>在左侧画完后，点击「让它动起来」，</p>
                <p>你的画就会变成会打招呼的纸偶小伙伴。</p>
              </div>
            )}
          </div>

          {puppet && (
            <>
              <div className="puppet-speech-bubble" role="status" aria-live="polite">
                <div className="puppet-speech-meta">
                  <strong>{puppet.name}</strong>
                  <span className="puppet-mood-tag">{puppet.mood}</span>
                  <small>动作：{MOTION_REACTIONS[puppet.motion].label}（点击纸偶可切换）</small>
                </div>
                <p>{bubbleLine}</p>
              </div>
              <div className="puppet-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => onBringToRehearsal(puppet)}
                >
                  放进魔法书并去预演 →
                </button>
                <button type="button" onClick={() => onReturnToBook(puppet)}>
                  回魔法书看看它立起来 ✨
                </button>
                <button type="button" onClick={handlePuppetTap}>
                  换个动作
                </button>
              </div>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
