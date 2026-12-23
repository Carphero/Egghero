import { useEffect, useRef, useState } from "react";
import type { View } from "./home";
import "./popup-book.css";

export type BookSceneId = "tea-shop" | "service-counter";

export type LaunchPayload = {
  scene: BookSceneId;
  difficulty: "direct" | "clarifying";
  dynamic: boolean;
  autoEnter: boolean;
};

const cutout = (file: string) => `${import.meta.env.BASE_URL}art/papercraft/cutouts/${file}`;

const SCENE_META: Record<BookSceneId, {
  title: string;
  role: string;
  goal: string;
  cta: string;
}> = {
  "tea-shop": {
    title: "纸艺奶茶店",
    role: "温暖耐心的奶茶店员（AgentArts 真实扮演）",
    goal: "按自己的节奏看菜单、点单、修改糖度冰量、核对订单并取餐。",
    cta: "走进奶茶店",
  },
  "service-counter": {
    title: "社区办事窗口",
    role: "耐心清晰的窗口工作人员（AgentArts 真实扮演）",
    goal: "练习请对方放慢语速、确认步骤，或把关键流程写下来。",
    cta: "走到办事窗口",
  },
};

export function PopupBook({
  reduceMotion,
  completedCount,
  onEnterImmersive,
  onOpenSceneList,
  onNavigate,
  onFocusChat,
  onFocusMood,
}: {
  reduceMotion: boolean;
  completedCount: number;
  onEnterImmersive: (payload: LaunchPayload) => void;
  onOpenSceneList: () => void;
  onNavigate: (view: View) => void;
  onFocusChat: () => void;
  onFocusMood: () => void;
}) {
  const [flatMode, setFlatMode] = useState(false);
  const [previewScene, setPreviewScene] = useState<BookSceneId | null>(null);
  const [difficulty, setDifficulty] = useState<"direct" | "clarifying">("direct");
  const [dynamic, setDynamic] = useState(true);
  const [transitionStep, setTransitionStep] = useState<"idle" | "pushing" | "dissolving">("idle");
  const timers = useRef<number[]>([]);

  useEffect(() => () => {
    timers.current.forEach((id) => window.clearTimeout(id));
  }, []);

  const staticLayout = reduceMotion || flatMode;
  const litStars = Math.min(3, Math.max(0, completedCount));

  function enterScene(scene: BookSceneId, skipAnimation = false) {
    if (transitionStep !== "idle") return;
    const payload: LaunchPayload = { scene, difficulty, dynamic, autoEnter: true };
    if (staticLayout || skipAnimation) {
      onEnterImmersive(payload);
      return;
    }
    // Step 2: Straight linear push-in (750ms, no rotation) -> Step 3: Paper cross-dissolve (450ms)
    setPreviewScene(scene);
    setTransitionStep("pushing");
    const t1 = window.setTimeout(() => setTransitionStep("dissolving"), 740);
    const t2 = window.setTimeout(() => onEnterImmersive(payload), 1160);
    timers.current = [t1, t2];
  }

  const activeMeta = previewScene ? SCENE_META[previewScene] : null;

  return (
    <section
      className={
        "storybook-stage"
        + (staticLayout ? " is-reduced" : "")
        + (transitionStep === "dissolving" ? " is-dissolving" : "")
      }
      aria-labelledby="title"
    >
      <div className="storybook-topbar">
        <div className="storybook-heading">
          <h1 id="title">翻开立体书，先练一遍</h1>
          <p>点击书页上的奶茶店或窗口小屋，先看预告再慢慢走进现场。</p>
        </div>
        <div className="storybook-topbar-actions">
          <span className="sunflower-pill" aria-label={`已完成 ${litStars} 颗预演小金星`}>
            {"★".repeat(litStars)}{"☆".repeat(3 - litStars)} 预演星光 {litStars}/3
          </span>
          <button
            type="button"
            className="storybook-chip-btn"
            aria-pressed={flatMode}
            onClick={() => setFlatMode((v) => !v)}
          >
            {staticLayout ? "查看立体书页" : "切换 2D 平铺列表"}
          </button>
          <button type="button" className="storybook-chip-btn" onClick={onOpenSceneList}>
            全部 10 个日常场景 →
          </button>
        </div>
      </div>

      {staticLayout ? (
        <div className="storybook-flat-grid" aria-label="平面书页场景列表">
          <button
            type="button"
            className="flat-story-card"
            onClick={() => setPreviewScene("tea-shop")}
          >
            <img src={cutout("tea-kiosk.webp")} alt="纸艺奶茶店" />
            <strong>纸艺奶茶店</strong>
            <small>与真实扮演的店员练习点单、改单与取餐</small>
          </button>
          <button
            type="button"
            className="flat-story-card"
            onClick={() => setPreviewScene("service-counter")}
          >
            <img src={cutout("library-cottage.webp")} alt="社区办事窗口" />
            <strong>社区办事窗口</strong>
            <small>练习请对方放慢语速，或把步骤写下来</small>
          </button>
          <button
            type="button"
            className="flat-story-card"
            onClick={onFocusChat}
          >
            <img src={cutout("egghero-standee.webp")} alt="蛋蛋伙伴" />
            <strong>和蛋蛋聊一聊</strong>
            <small>说说今天的小困扰，或记下一朵今日心情</small>
          </button>
        </div>
      ) : (
        <div className="popup-viewport">
          <div
            className={
              "popup-camera"
              + (transitionStep !== "idle" && previewScene === "tea-shop" ? " is-pushing-tea" : "")
              + (transitionStep !== "idle" && previewScene === "service-counter" ? " is-pushing-counter" : "")
            }
          >
            <div className="popup-book-spread" role="region" aria-label="EggHero 手工纸艺立体书">
              <img
                className="popup-book-ground"
                src={cutout("ground-plaza.webp")}
                alt=""
              />
              <div className="popup-book-spine" aria-hidden="true" />

              {/* Decorative Arch (stars rendered in art; progress pill shown in topbar) */}
              <div
                className={"standee standee-arch" + (previewScene ? " is-dimmed" : "")}
                aria-hidden="true"
              >
                <img src={cutout("prop-arch.webp")} alt="" />
              </div>

              {/* Background Trees & Bush */}
              <div className={"standee standee-tree-left" + (previewScene ? " is-dimmed" : "")} aria-hidden="true">
                <img src={cutout("prop-tree.webp")} alt="" />
              </div>
              <div className={"standee standee-bush-left" + (previewScene ? " is-dimmed" : "")} aria-hidden="true">
                <img src={cutout("prop-bush.webp")} alt="" />
              </div>

              {/* Left Hero: Tea Kiosk Standee */}
              <button
                type="button"
                className={
                  "standee standee-interactive standee-tea"
                  + (previewScene === "tea-shop" ? " is-focused" : previewScene ? " is-dimmed" : "")
                  + (transitionStep !== "idle" && previewScene === "tea-shop" ? " is-entering" : "")
                }
                aria-label="打开奶茶店预演预告"
                onClick={() => setPreviewScene((cur) => (cur === "tea-shop" ? null : "tea-shop"))}
              >
                <span className="door-warm-glow" aria-hidden="true" />
                <img src={cutout("tea-kiosk.webp")} alt="纸艺奶茶店小屋" />
                <span className="standee-badge is-primary">奶茶店 · 真实扮演</span>
              </button>

              {/* Center Protagonist: EggHero Standee */}
              <button
                type="button"
                className={
                  "standee standee-interactive standee-egg"
                  + (previewScene ? " is-dimmed" : "")
                }
                aria-label="和蛋蛋聊天"
                onClick={onFocusChat}
              >
                <img src={cutout("egghero-standee.webp")} alt="蛋蛋纸艺立牌" />
                <span className="standee-badge">蛋蛋陪伴</span>
              </button>

              {/* Right Hero: Service Counter / Cottage */}
              <button
                type="button"
                className={
                  "standee standee-interactive standee-library"
                  + (previewScene === "service-counter" ? " is-focused" : previewScene ? " is-dimmed" : "")
                }
                aria-label="打开办事窗口预演预告"
                onClick={() => setPreviewScene((cur) => (cur === "service-counter" ? null : "service-counter"))}
              >
                <img src={cutout("library-cottage.webp")} alt="社区办事窗口小屋" />
                <span className="standee-badge">办事窗口</span>
              </button>

              {/* Functional Decorations: Sunflower & Mini Mailbox -> Mood Check-in */}
              <button
                type="button"
                className={
                  "standee standee-interactive standee-sunflower"
                  + (previewScene ? " is-dimmed" : "")
                }
                aria-label="今日心情打卡"
                title="今日心情打卡"
                onClick={onFocusMood}
              >
                <img src={cutout("prop-sunflower.webp")} alt="向日葵盆栽" />
              </button>
              <button
                type="button"
                className={
                  "standee standee-interactive standee-mailbox"
                  + (previewScene ? " is-dimmed" : "")
                }
                aria-label="心情树洞邮筒"
                title="心情树洞与打卡"
                onClick={onFocusMood}
              >
                <img src={cutout("prop-mailbox.webp")} alt="迷你邮筒" />
              </button>

              {/* Right-Edge Cardstock Index Tabs */}
              <div className="popup-index-tabs" aria-label="书页索引页签">
                <button type="button" className="popup-tab popup-tab-support" onClick={() => onNavigate("sketch")}>
                  魔法画板
                </button>
                <button type="button" className="popup-tab popup-tab-album" onClick={() => onNavigate("chat")}>
                  支持对话
                </button>
                <button type="button" className="popup-tab popup-tab-settings" onClick={() => onNavigate("settings")}>
                  设置
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 1: Warm Cream Paper Preview Card */}
      {activeMeta && previewScene && transitionStep === "idle" && (
        <div className="preview-card-backdrop">
          <div className="preview-card" role="region" aria-label="预演预告卡">
            <div className="preview-card-head">
              <div>
                <h2>{activeMeta.title} · 预演预告</h2>
                <p>你将遇见：{activeMeta.role}</p>
                <p>{activeMeta.goal}</p>
              </div>
              <button type="button" className="storybook-chip-btn" onClick={() => setPreviewScene(null)}>
                先看看别的
              </button>
            </div>
            <span className="preview-reassure">🌿 随时可以暂停、请蛋蛋帮忙，或直接离开</span>
            <div className="preview-controls">
              <div className="preview-difficulty" role="group" aria-label="对方回应节奏">
                <span>对方回应节奏：</span>
                <button
                  type="button"
                  aria-pressed={difficulty === "direct"}
                  onClick={() => setDifficulty("direct")}
                >
                  直接配合
                </button>
                <button
                  type="button"
                  aria-pressed={difficulty === "clarifying"}
                  onClick={() => setDifficulty("clarifying")}
                >
                  温和追问一步
                </button>
              </div>
              <label className="preview-consent">
                <input
                  type="checkbox"
                  checked={dynamic}
                  onChange={(e) => setDynamic(e.target.checked)}
                />
                <span>
                  开启智能理解（当前场景、近期对话与你的原话会发送给华为云模型，用于理解换单、糖冰与自然对话；取消勾选仍可基础练习）
                </span>
              </label>
            </div>
            <div className="preview-actions">
              <button
                type="button"
                className="preview-enter-btn"
                onClick={() => enterScene(previewScene, false)}
              >
                {activeMeta.cta} →
              </button>
              {!staticLayout && (
                <button
                  type="button"
                  className="storybook-chip-btn"
                  onClick={() => enterScene(previewScene, true)}
                >
                  跳过推门动画直接进入
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
