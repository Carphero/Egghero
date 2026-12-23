import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { TeaShop3DScene, type TeaShop3DState, type TeaShopInteractId } from "./teashop3d-engine";
import "./teashop3d-stage.css";

const MORNING_FALLBACK = `${import.meta.env.BASE_URL}art/tea-shop-3d/Morning.jpg`;

// Highlight concrete keywords in Animal Crossing style (pine-green for actions/menu, warm terracotta for drinks/specs)
const HIGHLIGHT_RE = /(黑板菜单|大字菜单|菜单|核对订单|订单|取餐码|模拟付款|珍珠奶茶|茉莉奶绿|柠檬果茶|奶茶|果茶|奶绿|半糖|三分糖|五分糖|七分糖|无糖|全糖|少糖|少冰|去冰|常温|热的|¥\d+|\d+\s*元)/g;
const GREEN_KEYWORDS = /^(黑板菜单|大字菜单|菜单|核对订单|订单|取餐码|模拟付款)$/;

function renderHighlightedDialogue(text: string): ReactNode[] {
  const parts = text.split(HIGHLIGHT_RE);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (HIGHLIGHT_RE.test(part)) {
      HIGHLIGHT_RE.lastIndex = 0;
      const cls = GREEN_KEYWORDS.test(part) ? "ac-kw-green" : "ac-kw-orange";
      return <mark key={idx} className={cls}>{part}</mark>;
    }
    HIGHLIGHT_RE.lastIndex = 0;
    return <span key={idx}>{part}</span>;
  });
}

export interface TeaShop3DStageProps {
  role: string;
  subtitle: string;
  lastUserText?: string;
  modeLabel: string;
  modeKind: "local" | "cloud" | "direct" | "fallback";
  statusText: string;
  phase: TeaShop3DState["phase"];
  orderedProducts: string[];
  hasItems: boolean;
  canMark: boolean;
  clerkEmotion: "smile" | "listen" | "serve";
  speaking: boolean;
  voicePhase: "idle" | "starting" | "recording" | "processing";
  voiceInterim?: string;
  notice?: string;
  busy: boolean;
  overlayOpen: boolean;
  helpOpen: boolean;
  showCaptions: boolean;
  soundOn: boolean;
  reduceMotion: boolean;
  choices: string[];
  draft: string;
  onDraftChange: (value: string) => void;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  onSubmitForm: (event: FormEvent) => void;
  onChoosePhrase: (phrase: string) => void;
  onInteractProp: (id: TeaShopInteractId) => void;
  onReplayVoice: () => void;
  onMicToggle: () => void;
  onMicCancel: () => void;
  onOpenCue: () => void;
  onConfirmOrder: () => void;
  onCollectDrink: () => void;
  onEndRehearsal: () => void;
  onMarkTurn: () => void;
}

export function TeaShop3DStage(props: TeaShop3DStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<TeaShop3DScene | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [typingOpen, setTypingOpen] = useState(false);
  const [hoverTag, setHoverTag] = useState<{ label: string; x: number; y: number } | null>(null);
  const [activeChoiceIdx, setActiveChoiceIdx] = useState(0);
  const dialogueNonceRef = useRef(0);
  const lastSubtitleRef = useRef(props.subtitle);
  if (props.subtitle !== lastSubtitleRef.current) {
    lastSubtitleRef.current = props.subtitle;
    dialogueNonceRef.current += 1;
  }

  const interactRef = useRef(props.onInteractProp);
  interactRef.current = props.onInteractProp;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const engine = new TeaShop3DScene(canvas, {
        onInteract: (id) => interactRef.current(id),
        onHover: (_id, label, x, y) => {
          setHoverTag(label ? { label, x, y } : null);
        },
      });
      engineRef.current = engine;
      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    } catch {
      setWebglFailed(true);
    }
  }, []);

  useEffect(() => {
    engineRef.current?.setState({
      clerkEmotion: props.clerkEmotion,
      speaking: props.speaking,
      listening: props.voicePhase === "recording" || typingOpen,
      thinking: props.busy || props.voicePhase === "processing",
      phase: props.phase,
      orderedProducts: props.orderedProducts,
      helpOpen: props.helpOpen,
      reduceMotion: props.reduceMotion,
      dialogueNonce: dialogueNonceRef.current,
    });
  }, [
    props.clerkEmotion,
    props.speaking,
    props.voicePhase,
    props.busy,
    props.phase,
    props.orderedProducts,
    props.helpOpen,
    props.reduceMotion,
    props.subtitle,
    typingOpen,
  ]);

  useEffect(() => {
    if (typingOpen) {
      inputRef.current?.focus();
    }
  }, [typingOpen]);

  // Keep draft open if voice transcription or help chip populated draft
  useEffect(() => {
    if (props.draft.trim()) setTypingOpen(true);
  }, [props.draft]);

  // Reset highlighted choice index when choices change
  useEffect(() => {
    setActiveChoiceIdx(0);
  }, [props.choices.join("|")]);

  const visibleChoices = props.choices.slice(0, 3);
  const displaySubtitle =
    props.subtitle === "你好，请问想喝点什么？"
      ? "你好呀～今天想先看看左边的黑板菜单，还是直接点一杯奶茶呢？"
      : props.subtitle;

  return (
    <div className="ac-tea-stage">
      {/* Pure 3D Milk Tea Shop Diorama Canvas (with seamless Morning.jpg fallback if WebGL unavailable) */}
      <div className="ac-canvas-wrap">
        {webglFailed ? (
          <img className="ac-fallback-img" src={MORNING_FALLBACK} alt="清晨纸艺奶茶店" />
        ) : (
          <canvas
            ref={canvasRef}
            className="ac-canvas"
            aria-label="纸艺奶茶店 3D 场景，可拖动鼠标轻微环顾，点击黑板、蛋蛋或饮品杯互动"
          />
        )}
        {hoverTag && !props.overlayOpen && (
          <div
            className="ac-hover-tag"
            style={{ left: `${hoverTag.x}px`, top: `${hoverTag.y}px` }}
            aria-hidden="true"
          >
            {hoverTag.label}
          </div>
        )}
      </div>

      {/* Animal Crossing Cloud Dialogue Theater HUD */}
      {!props.overlayOpen && (
        <div className="ac-hud">
          {/* Clean contextual action row — only show live workflow CTAs or voice/status notices when active */}
          {(props.statusText || props.notice || props.voiceInterim || props.voicePhase === "recording" || props.hasItems || props.phase === "confirming" || props.phase === "pickup" || props.phase === "collected") && (
            <div className="ac-meta-row">
              {props.voicePhase === "recording" ? (
                <span className="ac-status-pill is-listening" role="status">
                  {props.voiceInterim ? `正在听：${props.voiceInterim}` : "正在听你说，说完再点一下按钮或点取消…"}
                </span>
              ) : props.notice ? (
                <span className="ac-status-pill" role="status">{props.notice}</span>
              ) : props.statusText ? (
                <span className="ac-status-pill" role="status">{props.statusText}</span>
              ) : null}
              <div className="ac-mini-actions">
                {props.phase === "ordering" && props.hasItems && (
                  <button type="button" className="ac-mini-btn is-primary" disabled={props.busy} onClick={props.onConfirmOrder}>
                    核对订单
                  </button>
                )}
                {props.phase === "confirming" && (
                  <button type="button" className="ac-mini-btn is-primary" disabled={props.busy} onClick={props.onConfirmOrder}>
                    确认订单
                  </button>
                )}
                {props.phase === "pickup" && (
                  <button type="button" className="ac-mini-btn is-primary" disabled={props.busy} onClick={props.onCollectDrink}>
                    领取饮品
                  </button>
                )}
                {props.phase === "collected" && (
                  <button type="button" className="ac-mini-btn is-primary" disabled={props.busy} onClick={props.onEndRehearsal}>
                    结束预演
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="ac-dialogue-cluster">
            {/* Floating Mint-Cream Choice Cloud (Animal Crossing Right-Shoulder Option Bubble) */}
            {visibleChoices.length > 0 && (
              <div className="ac-choice-cloud" role="group" aria-label="快捷回应选项">
                <svg className="ac-choice-svg" viewBox="0 0 360 190" preserveAspectRatio="none" aria-hidden="true">
                  <path
                    d="M34,42 C32,18 68,6 108,16 C134,2 184,2 214,16 C254,4 302,16 318,40 C346,48 356,82 344,114 C354,144 334,174 294,176 C262,188 214,186 184,176 C146,188 94,186 66,172 C24,174 4,144 16,112 C4,80 14,50 34,42 Z"
                    fill="#ebf7e5"
                    stroke="#cfe5c4"
                    strokeWidth="3"
                  />
                </svg>
                <div className="ac-choice-list">
                  {visibleChoices.map((phrase, idx) => (
                    <button
                      key={phrase}
                      type="button"
                      className={"ac-choice-item" + (activeChoiceIdx === idx ? " is-active" : "")}
                      disabled={props.busy}
                      onMouseEnter={() => setActiveChoiceIdx(idx)}
                      onFocus={() => setActiveChoiceIdx(idx)}
                      onClick={() => props.onChoosePhrase(phrase)}
                    >
                      <span className="ac-choice-arrow" aria-hidden="true">▶</span>
                      <span>{phrase}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Main Center Animal Crossing Ivory Cloud Dialogue Box */}
            <div className="ac-cloud-box">
              {/* Handcrafted Scalloped Cloud SVG Background */}
              <svg className="ac-cloud-svg" viewBox="0 0 860 220" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d="M52,58 C56,28 108,18 158,30 C196,10 264,8 312,26 C358,8 438,8 486,26 C536,10 606,10 650,28 C706,16 768,26 792,56 C836,68 854,112 836,152 C832,186 790,206 734,202 C692,216 620,214 574,202 C522,216 446,216 394,202 C342,216 266,216 218,202 C164,214 96,210 62,188 C18,176 4,132 22,94 C16,74 30,62 52,58 Z"
                  fill="#fffdf6"
                  stroke="#ead9be"
                  strokeWidth="3"
                />
              </svg>

              {/* Tilted Terracotta Nameplate */}
              <div className="ac-nameplate">{props.role}</div>

              {/* Replay Voice Small Speaker Icon on Cloud Shoulder */}
              <button
                type="button"
                className="ac-replay-btn"
                aria-label="重听店员这句话"
                title="朗读这句话"
                onClick={props.onReplayVoice}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12" />
                </svg>
              </button>

              {/* Clerk Dialogue Copy */}
              <div
                className={"ac-dialogue-text" + (props.showCaptions || !props.soundOn ? "" : " visually-hidden")}
                aria-live="polite"
              >
                <p>{renderHighlightedDialogue(displaySubtitle)}</p>
              </div>

              {/* Bouncing Animal Crossing Caret */}
              <span className="ac-caret" aria-hidden="true">▼</span>

              {/* Bottom-Edge Click-to-Talk Voice | Keyboard Capsule */}
              {!typingOpen ? (
                <div className="ac-input-capsule">
                  <button
                    type="button"
                    className={"ac-mic-trigger" + (props.voicePhase === "recording" || props.voicePhase === "starting" ? " is-recording" : "")}
                    disabled={props.busy || props.voicePhase === "processing"}
                    aria-label={props.voicePhase === "recording" || props.voicePhase === "starting" ? "点一下完成说话" : "点一下开始说话"}
                    title={props.voicePhase === "recording" || props.voicePhase === "starting" ? "点一下完成说话" : "点一下开始说话"}
                    onClick={props.onMicToggle}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8" />
                    </svg>
                    <span>
                      {props.voicePhase === "recording"
                        ? "点一下说完"
                        : props.voicePhase === "starting"
                          ? "启动中…"
                          : props.voicePhase === "processing"
                            ? "识别中…"
                            : "点击说话"}
                    </span>
                  </button>
                  {(props.voicePhase === "recording" || props.voicePhase === "starting") && (
                    <>
                      <span className="ac-capsule-divider" aria-hidden="true" />
                      <button
                        type="button"
                        className="ac-mic-cancel"
                        aria-label="取消本次语音"
                        onClick={props.onMicCancel}
                      >
                        取消
                      </button>
                    </>
                  )}
                  <span className="ac-capsule-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="ac-kbd-trigger"
                    aria-label="切换到打字输入"
                    title="打字输入"
                    onClick={() => setTypingOpen(true)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="5" width="20" height="14" rx="2.5" />
                      <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8" />
                    </svg>
                  </button>
                </div>
              ) : (
                <form
                  className="ac-typing-bar"
                  onSubmit={(event) => {
                    props.onSubmitForm(event);
                    if (props.draft.trim()) setTypingOpen(false);
                  }}
                >
                  <button
                    type="button"
                    className={"ac-typing-collapse" + (props.voicePhase === "recording" || props.voicePhase === "starting" ? " is-recording" : "")}
                    aria-label={props.voicePhase === "recording" || props.voicePhase === "starting" ? "点一下完成说话" : "点一下开始说话"}
                    title={props.voicePhase === "recording" || props.voicePhase === "starting" ? "点一下完成说话" : "点一下开始说话"}
                    disabled={props.busy || props.voicePhase === "processing"}
                    onClick={props.onMicToggle}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8" />
                    </svg>
                  </button>
                  {(props.voicePhase === "recording" || props.voicePhase === "starting") && (
                    <button
                      type="button"
                      className="ac-mic-cancel"
                      aria-label="取消本次语音"
                      onClick={props.onMicCancel}
                    >
                      取消
                    </button>
                  )}
                  <input
                    ref={inputRef}
                    type="text"
                    value={props.draft}
                    maxLength={500}
                    disabled={props.busy}
                    placeholder={props.voicePhase === "recording" ? "正在听你说，点左侧麦克风结束…" : `想对${props.role}说什么…`}
                    onChange={(event) => props.onDraftChange(event.target.value)}
                    onCompositionStart={props.onCompositionStart}
                    onCompositionEnd={props.onCompositionEnd}
                  />
                  <button
                    type="submit"
                    className="ac-send-btn"
                    disabled={props.busy || !props.draft.trim()}
                  >
                    发送
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
