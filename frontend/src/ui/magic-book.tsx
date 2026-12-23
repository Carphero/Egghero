import { useEffect, useRef, useState } from "react";
import type { LaunchPayload, BookSceneId } from "./popup-book";
import type { SketchBuddy } from "./sketchpad";
import type { View } from "./home";
import "./magic-book.css";

const cutout = (file: string) => `${import.meta.env.BASE_URL}art/papercraft/cutouts/${file}`;

const SKY_STARS = [
  [6, 10, 2.5, 0], [14, 24, 3, 0.6], [22, 8, 2, 1.3], [33, 15, 3.5, 0.3],
  [44, 6, 2.5, 1.1], [56, 12, 3, 0.7], [68, 9, 2, 1.6], [78, 19, 3.5, 0.2],
  [88, 11, 2.5, 0.9], [94, 28, 3, 1.4], [9, 78, 2.5, 0.5], [19, 88, 3, 1.2],
  [82, 84, 3, 0.4], [92, 72, 2.5, 1.0], [48, 92, 2.5, 0.8], [66, 89, 2, 1.5],
] as const;

type BookSpreadScene = {
  id: BookSceneId;
  pageLabel: string;
  title: string;
  role: string;
  goal: string;
  cta: string;
  heroArt: string;
  leftProp: string;
  rightProp: string;
  showArch: boolean;
  eggLine: string;
};

const SPREAD_SCENES: readonly BookSpreadScene[] = [
  {
    id: "tea-shop",
    pageLabel: "第 1 页 · 奶茶店",
    title: "纸艺奶茶店",
    role: "温暖耐心的奶茶店员（华为云 AgentArts 真实扮演）",
    goal: "按自己的节奏看菜单、点单、修改糖冰、调侃聊天并完成模拟取餐。",
    cta: "推门走进奶茶店",
    heroArt: "tea-kiosk.webp",
    leftProp: "prop-tree.webp",
    rightProp: "prop-bush.webp",
    showArch: true,
    eggLine: "点左边小气泡去画画或聊天，点右边奶茶店就能推门进去练一遍！",
  },
  {
    id: "service-counter",
    pageLabel: "第 2 页 · 办事窗口",
    title: "社区办事窗口",
    role: "耐心清晰的窗口工作人员（华为云 AgentArts 真实扮演）",
    goal: "练习请对方放慢语速、分步确认，或把办理流程写下来。",
    cta: "走到办事窗口",
    heroArt: "library-cottage.webp",
    leftProp: "prop-sunflower.webp",
    rightProp: "prop-mailbox.webp",
    showArch: false,
    eggLine: "翻到办事窗口这一页啦！你画的另外两个小伙伴也可以浮在左页陪你。",
  },
];

export function MagicBookLanding({
  reduceMotion,
  buddies,
  activeBuddy,
  onSelectBuddy,
  onNavigate,
  onEnterScene,
}: {
  reduceMotion: boolean;
  buddies: SketchBuddy[];
  activeBuddy?: SketchBuddy;
  onSelectBuddy: (buddy: SketchBuddy) => void;
  onNavigate: (view: View) => void;
  onEnterScene: (payload: LaunchPayload) => void;
}) {
  const [pageIndex, setPageIndex] = useState(0);
  const [flipping, setFlipping] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [difficulty, setDifficulty] = useState<"direct" | "clarifying">("direct");
  const [dynamic, setDynamic] = useState(true);
  const [transitionStep, setTransitionStep] = useState<"idle" | "pushing" | "dissolving">("idle");
  const timers = useRef<number[]>([]);

  useEffect(() => () => {
    timers.current.forEach((id) => window.clearTimeout(id));
  }, []);

  const currentScene = SPREAD_SCENES[pageIndex];
  const nextIndex = (pageIndex + 1) % SPREAD_SCENES.length;
  const nextScene = SPREAD_SCENES[nextIndex];

  // Show 2 user artworks per spread page!
  const pageArtworks = buddies.slice(pageIndex * 2, pageIndex * 2 + 2);

  function flipToPage(targetIdx: number) {
    if (targetIdx === pageIndex || flipping || transitionStep !== "idle") return;
    setPreviewOpen(false);
    if (reduceMotion) {
      setPageIndex(targetIdx);
      return;
    }
    setFlipping(true);
    const t1 = window.setTimeout(() => {
      setPageIndex(targetIdx);
      setFlipping(false);
    }, 240);
    timers.current.push(t1);
  }

  function enterCurrentScene(skipAnimation = false) {
    if (transitionStep !== "idle") return;
    const payload: LaunchPayload = {
      scene: currentScene.id,
      difficulty,
      dynamic,
      autoEnter: true,
    };
    if (reduceMotion || skipAnimation) {
      onEnterScene(payload);
      return;
    }
    setPreviewOpen(false);
    setTransitionStep("pushing");
    const t1 = window.setTimeout(() => setTransitionStep("dissolving"), 720);
    const t2 = window.setTimeout(() => onEnterScene(payload), 1140);
    timers.current.push(t1, t2);
  }

  return (
    <div className={"magic-book-viewport" + (transitionStep === "dissolving" ? " is-dissolving" : "")}>
      {/* Starry Night Color-Depth Backdrop */}
      <div className="magic-sky-stars" aria-hidden="true">
        {SKY_STARS.map(([left, top, size, delay], i) => (
          <span
            key={i}
            className="magic-sky-dot"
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

      {/* Minimal Top Whisper (NO traditional heavy header bar) */}
      <div className="magic-book-chrome">
        <div className="magic-brand-whisper">
          <strong>EggHero</strong>
          <span>蛋蛋立体魔法书</span>
        </div>
        <div className="magic-chrome-pills">
          <button
            type="button"
            className="magic-glass-pill"
            onClick={() => onNavigate("settings")}
            aria-label="打开感官与无障碍设置"
          >
            ⚙️ 感官设置
          </button>
        </div>
      </div>

      {/* Open 2.5D Stereoscopic Double-Spread Book */}
      <div className="magic-book-stage">
        <div className={"magic-book-camera" + (transitionStep !== "idle" ? " is-pushing-right" : "")}>
          <div className="magic-book-spread" role="region" aria-label="EggHero 立体魔法书">
            <div className="magic-book-spine" aria-hidden="true" />

            {/* === LEFT PAGE: Floating Navigation Bubbles + Per-Page User Artworks + EggHero === */}
            <section className="magic-left-page" aria-label="魔法书左页导航与作品展示">
              <div className="left-page-intro">
                <span className="left-page-kicker">✦ 慢慢来，选你想去的地方</span>
                <h1 id="title">翻开书页，先练一遍</h1>
                <p>左边随时画画或聊一聊，右边一页就是一个真实扮演的生活场景。</p>
              </div>

              {/* Floating Soft-Toned Navigation Bubbles */}
              <div className="floating-nav-bubbles" role="navigation" aria-label="书页悬浮导航">
                <button
                  type="button"
                  className="nav-bubble nav-bubble-sketch"
                  onClick={() => onNavigate("sketch")}
                >
                  <span className="nav-bubble-icon" aria-hidden="true">🎨</span>
                  <strong>魔法画板</strong>
                  <small>画一个会动的小伙伴，放进书页里</small>
                </button>
                <button
                  type="button"
                  className="nav-bubble nav-bubble-chat"
                  onClick={() => onNavigate("chat")}
                >
                  <span className="nav-bubble-icon" aria-hidden="true">💬</span>
                  <strong>支持对话</strong>
                  <small>语音或打字跟蛋蛋聊聊困扰</small>
                </button>
              </div>

              {/* Per-Page User Artwork Showcase (2 floating slots per spread!) */}
              <div className="left-art-showcase" aria-label="本页展示的你的画作">
                <div className="left-art-showcase-head">
                  <span>✨ 本页浮着你的画作（{pageIndex * 2 + 1}–{pageIndex * 2 + 2}）</span>
                  <span>共 {buddies.length} 个作品</span>
                </div>
                <div className="left-art-bubbles">
                  {[0, 1].map((slotIdx) => {
                    const art = pageArtworks[slotIdx];
                    if (art) {
                      const isActive = activeBuddy?.imageDataUrl === art.imageDataUrl;
                      return (
                        <button
                          key={art.name + slotIdx}
                          type="button"
                          className={"art-bubble-slot" + (isActive ? " is-active-buddy" : "")}
                          onClick={() => onSelectBuddy(art)}
                          title={`选中「${art.name}」陪你预演`}
                        >
                          <img
                            className={reduceMotion ? "" : `puppet-motion-${art.motion}`}
                            src={art.imageDataUrl}
                            alt={art.name}
                          />
                          <span>{art.name}{isActive ? " · 陪伴中" : ""}</span>
                        </button>
                      );
                    }
                    return (
                      <button
                        key={"empty-" + slotIdx}
                        type="button"
                        className="art-bubble-slot is-empty"
                        onClick={() => onNavigate("sketch")}
                      >
                        <b aria-hidden="true">＋</b>
                        <span>画个小伙伴立在这里</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* EggHero Protagonist Standee Always Present */}
              <div className="left-egghero-row">
                <button
                  type="button"
                  className="left-egghero-standee"
                  onClick={() => onNavigate("chat")}
                  aria-label="和蛋蛋聊天"
                  title="点击和蛋蛋聊天"
                >
                  <img src={cutout("egghero-standee.webp")} alt="EggHero 蛋蛋立牌" />
                </button>
                <div className="left-egghero-say">
                  <strong>EggHero 蛋蛋</strong>
                  <p>{currentScene.eggLine}</p>
                </div>
              </div>
            </section>

            {/* === RIGHT PAGE: One-Scene-Per-Page 2.5D Pop-Up Stage === */}
            <section
              className={
                "magic-right-page"
                + (currentScene.id === "service-counter" ? " scene-counter" : "")
                + (flipping ? " is-flipping" : "")
              }
              aria-label={`魔法书右页：${currentScene.title}`}
            >
              <img className="right-scene-ground" src={cutout("ground-plaza.webp")} alt="" />
              <div className="right-scene-wash" aria-hidden="true" />

              <div className="right-page-header">
                <span className="right-scene-pill">{currentScene.pageLabel}</span>
                <span className="right-page-num">
                  {pageIndex + 1} / {SPREAD_SCENES.length}
                </span>
              </div>

              <div className="right-popup-arena">
                {currentScene.showArch && (
                  <div className="book-standee book-standee-arch" aria-hidden="true">
                    <img src={cutout("prop-arch.webp")} alt="" />
                  </div>
                )}
                <div className="book-standee book-standee-prop-l" aria-hidden="true">
                  <img src={cutout(currentScene.leftProp)} alt="" />
                </div>
                <div className="book-standee book-standee-prop-r" aria-hidden="true">
                  <img src={cutout(currentScene.rightProp)} alt="" />
                </div>

                {/* User's Active Hand-Drawn Buddy Standing Right Inside the 2.5D Plaza! */}
                {activeBuddy && (
                  <button
                    type="button"
                    className="book-standee book-standee-user-buddy"
                    onClick={() => onNavigate("sketch")}
                    title={`你的手绘小伙伴「${activeBuddy.name}」正陪你站在广场里`}
                  >
                    <img
                      className={reduceMotion ? "" : `puppet-motion-${activeBuddy.motion}`}
                      src={activeBuddy.imageDataUrl}
                      alt={activeBuddy.name}
                    />
                    <span className="user-buddy-tag">{activeBuddy.name}</span>
                  </button>
                )}

                {/* Main Scene Building Standee */}
                <button
                  type="button"
                  className={"book-standee book-standee-hero" + (previewOpen ? " is-selected" : "")}
                  onClick={() => setPreviewOpen((v) => !v)}
                  aria-label={`打开${currentScene.title}预演预告`}
                >
                  <span className="hero-door-glow" aria-hidden="true" />
                  <img src={cutout(currentScene.heroArt)} alt={currentScene.title} />
                  <span className="hero-enter-tag">点击进入 · {currentScene.title}</span>
                </button>
              </div>

              <div className="right-page-footer">
                <div className="page-dots" role="tablist" aria-label="切换场景页">
                  {SPREAD_SCENES.map((sc, idx) => (
                    <button
                      key={sc.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === pageIndex}
                      aria-label={sc.title}
                      className={"page-dot" + (idx === pageIndex ? " is-current" : "")}
                      onClick={() => flipToPage(idx)}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="page-flip-btn"
                  onClick={() => flipToPage(nextIndex)}
                >
                  {pageIndex === 0 ? `翻到下一页：${nextScene.title} →` : `← 翻回上一页：${nextScene.title}`}
                </button>
              </div>

              {/* Floating Warm Tonal Preview Card */}
              {previewOpen && transitionStep === "idle" && (
                <div className="magic-preview-sheet" role="region" aria-label="预演预告卡">
                  <div className="magic-preview-head">
                    <div>
                      <h2>{currentScene.title} · 预演预告</h2>
                      <p>{currentScene.role}</p>
                      <p>{currentScene.goal}</p>
                    </div>
                    <button type="button" className="magic-soft-btn" onClick={() => setPreviewOpen(false)}>
                      收起
                    </button>
                  </div>
                  <div className="preview-difficulty" role="group" aria-label="对方回应节奏">
                    <span>对方节奏：</span>
                    <button type="button" className="magic-soft-btn" aria-pressed={difficulty === "direct"} onClick={() => setDifficulty("direct")}>
                      直接配合
                    </button>
                    <button type="button" className="magic-soft-btn" aria-pressed={difficulty === "clarifying"} onClick={() => setDifficulty("clarifying")}>
                      温和追问一步
                    </button>
                  </div>
                  <label className="preview-consent">
                    <input type="checkbox" checked={dynamic} onChange={(e) => setDynamic(e.target.checked)} />
                    <span>开启智能理解（当前场景与原话将发送给华为云模型；取消也可基础练习）</span>
                  </label>
                  <div className="magic-preview-actions">
                    <button type="button" className="magic-enter-btn" onClick={() => enterCurrentScene(false)}>
                      {currentScene.cta} →
                    </button>
                    {!reduceMotion && (
                      <button type="button" className="magic-soft-btn" onClick={() => enterCurrentScene(true)}>
                        跳过推门动画
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
