import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { savePlan } from "./practice-records";
import { paperArt, useDraft } from "./ui/common";
import {
  BUS_STOPS,
  SCENES,
  SCENE_ORDER,
  type DifficultyId,
  type LaunchPayload,
  type SceneId,
  type ScenePropItem,
} from "./scenes-catalog";
import type { SketchBuddy } from "./ui/sketchpad";
import { TeaShop3DStage } from "./ui/teashop3d-stage";
import type { TeaShopInteractId } from "./ui/teashop3d-engine";
import { supportsRecognition, supportsRecording, useCloudRecognition, useRehearsalPlayback, useRehearsalVoice } from "./rehearsal-voice";
import "./rehearsal-planet.css";

const base = "/api/rehearsal/sessions";
const companionLine = "慢慢来，不着急。可以先看菜单，也可以问店员有什么推荐。";
const paperCutout = (file: string) => `${import.meta.env.BASE_URL}art/papercraft/cutouts/${file}`;
const BUDDY_CHEERS = [
  "我就在旁边陪着你，慢慢说就好～",
  "不用急着立刻回答，想停随时可以暂停。",
  "说错了也没关系，可以随时改口哦。",
  "你已经做得很好了，按自己的节奏来！",
];
const CUE_PRESETS = [
  "你好，我想点一杯奶茶，麻烦您说慢一点，谢谢。",
  "不好意思，可以帮我把办理步骤写下来吗？",
  "请稍等一下，我需要几秒钟想一想。",
];
type Page = "planet" | "prepare" | "outside" | "shop" | "recap";
type Overlay = "menu" | "text" | "history" | "help" | "pause" | "confirm" | "exit" | "restart" | "cue";
type Action = "text" | "basic" | "mark" | "retry" | "menu" | "help" | "pause" | "resume" | "confirm" | "edit" | "pay" | "collect" | "end";
type Scene = SceneId;
type Product = { name: string; price: number };
export type Session = {
  id: string;
  version: number;
  phase: "ordering" | "confirming" | "preparing" | "pickup" | "collected" | "ended";
  overlay: "help" | "pause" | null;
  items: { product: string; quantity: number; sugar: string; ice: string }[];
  total: number;
  catalog: Record<string, Product>;
  paid: boolean;
  messages: { speaker: "assistant" | "user"; text: string; source?: "cloud" | "direct" | "local" }[];
  counter_step?: number;
  counter_question?: boolean;
  dynamic: boolean;
  allow_model?: boolean;
  menu_open: boolean;
  mode: "local" | "cloud" | "direct" | "fallback";
  fallback_reason?: string | null;
  clerk_emotion?: "smile" | "listen" | "serve";
  help_suggestions?: string[];
  landmarks?: string[];
  scene?: SceneId;
  difficulty?: DifficultyId;
  speech: "sis" | "browser" | "offline";
  model_available: boolean;
  roleplay_available?: boolean;
  needs_support: boolean;
  can_mark: boolean;
  review: { source: string; suggestion: string } | null;
};

async function request(url: string, signal: AbortSignal, body?: object): Promise<Session> {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
    cache: "no-store",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    const issue = Array.isArray(problem?.detail) && problem.detail.length === 1 ? problem.detail[0] : null;
    if (url === base && response.status === 422 && body && "allow_model" in body
      && issue?.type === "extra_forbidden" && issue.loc?.length === 2
      && issue.loc[0] === "body" && issue.loc[1] === "allow_model") {
      const { allow_model, ...legacySetup } = body;
      return request(url, signal, legacySetup);
    }
    throw Object.assign(new Error(problem?.detail ?? "rehearsal_request_failed"), { status: response.status });
  }
  return response.json();
}

const icons = {
  back: "m14 5-7 7 7 7M7 12h13",
  keyboard: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 13h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 16h8",
  mic: "M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8",
  history: "M4 4h16v13H9l-5 4zm4 5h8m-8 4h5",
  pause: "M9 5v14m6-14v14",
  sound: "M3 9h4l5-4v14l-5-4H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  mute: "M3 9h4l5-4v14l-5-4H3zm13 0 5 6m0-6-5 6",
  close: "m6 6 12 12m0-12L6 18",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function ShopButton({ children, onClick, primary = false, disabled = false }: {
  children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean;
}) {
  return <button type="button" className={primary ? "planet-primary" : undefined} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function RehearsalPlanet({
  voiceEntry,
  reduceMotion = false,
  buddy,
  initialLaunch,
  onHome,
}: {
  voiceEntry: boolean;
  reduceMotion?: boolean;
  buddy?: SketchBuddy;
  initialLaunch?: LaunchPayload;
  onHome: () => void;
}) {
  const [page, setPage] = useState<Page>(() => (initialLaunch ? (initialLaunch.autoEnter ? "outside" : "prepare") : "planet"));
  const [editedTip, setEditedTip] = useState<string>();
  const [scene, setScene] = useState<Scene>(initialLaunch?.scene ?? "tea-shop");
  const [difficulty, setDifficulty] = useState<DifficultyId>(
    initialLaunch?.difficulty ?? SCENES[initialLaunch?.scene ?? "tea-shop"].defaultDifficulty
  );
  const [dynamic, setDynamic] = useState(initialLaunch?.dynamic ?? true);
  const [cardScanned, setCardScanned] = useState(false);
  const autoEntered = useRef(false);
  const [cueText, setCueText] = useState(SCENES[initialLaunch?.scene ?? "tea-shop"].defaultCue);
  const [cueLarge, setCueLarge] = useState(false);
  const [cueSaved, setCueSaved] = useState(false);
  const [buddyCheerIdx, setBuddyCheerIdx] = useState(0);
  const [buddyBubbleOpen, setBuddyBubbleOpen] = useState(true);
  const [session, setSession] = useState<Session>();
  const [overlay, setOverlay] = useState<Overlay>();
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState("");
  const [muted, setMuted] = useDraft("rehearsal-muted", false);
  const [voiceAllowed, setVoiceAllowed] = useState(voiceEntry);
  const [playback, setPlayback] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [reduceSceneMotion, setReduceSceneMotion] = useDraft("rehearsal-reduce-motion", false);
  const [showCaptions, setShowCaptions] = useDraft("rehearsal-captions", true);
  const [busy, setBusy] = useState(false);
  const [checkedMic, setCheckedMic] = useState(false);
  const [saved, setSaved] = useState<"card" | "plan" | "both">();
  const [saving, setSaving] = useState(false);
  const [failedText, setFailedText] = useState("");
  const controller = useRef<AbortController>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const overlayTrigger = useRef<HTMLElement>(null);
  const active = useRef(true);
  const pausedAction = useRef<"help" | "pause" | null>(null);
  const endedAt = useRef<Date>(null);
  const composing = useRef(false);
  const retry = useRef<{ sessionId: string; action: Action; text: string; version: number; id: string }>(null);
  function reviewTranscript(text: string) {
    setDraft(text);
    openOverlay("text");
    setNotice("已填入转写文字，可以修改后发送。");
  }
  const browserVoice = useRehearsalVoice(reviewTranscript, setNotice);
  const cloudVoice = useCloudRecognition(session?.speech === "sis" ? `${base}/${session.id}/asr` : undefined,
    reviewTranscript, setNotice);
  const voice = session?.speech === "sis" ? cloudVoice : browserVoice;
  const canRecord = session?.speech === "sis" ? supportsRecording : supportsRecognition;
  const speech = useRehearsalPlayback(setSpeaking);
  const isTeaShop = scene === "tea-shop";
  const isBus = scene === "bus-route";
  const isCounter = scene === "service-counter";
  const sceneMeta = SCENES[scene];
  const role = sceneMeta.roleFor ? sceneMeta.roleFor(difficulty) : sceneMeta.role;
  const sceneName = sceneMeta.title;
  const sceneGoal = sceneMeta.goal;
  const phrases = sceneMeta.quickChips({
    difficulty,
    phase: session?.phase ?? "ordering",
    hasItems: Boolean(session?.items.length),
  });
  const helpLine = sceneMeta.helpLine;
  const stageProps = sceneMeta.props({
    phase: session?.phase ?? "ordering",
    hasItems: Boolean(session?.items.length),
    paid: Boolean(session?.paid),
    cardScanned,
  });
  const landmarks = session?.landmarks ?? [];

  useEffect(() => {
    active.current = true;
    window.speechSynthesis?.getVoices();
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [page]);
  useEffect(() => {
    if (overlay === "text") panel.current?.querySelector("textarea")?.focus();
    else if (overlay) panel.current?.focus();
    else if (overlayTrigger.current) {
      overlayTrigger.current.focus();
      overlayTrigger.current = null;
    }
  }, [overlay]);

  function playLine(text: string | undefined, role: "clerk" | "companion" = "clerk", current = session) {
    if (text) void speech.play(text, role, current?.speech === "sis" ? `${base}/${current.id}/tts` : undefined);
  }

  function speak(text: string | undefined, role: "clerk" | "companion" = "clerk", current = session) {
    if (playback && !muted) playLine(text, role, current);
  }

  function openOverlay(next: Overlay) {
    if (!overlay && document.activeElement instanceof HTMLElement) overlayTrigger.current = document.activeElement;
    setOverlay(next);
  }

  useEffect(() => {
    if (session?.phase !== "preparing" || overlay || busy) return;
    const polling = new AbortController();
    const interval = window.setInterval(() => {
      void request(base + "/" + session.id, polling.signal).then((current) => {
        if (polling.signal.aborted || current.phase !== "pickup") return;
        window.clearInterval(interval);
        setSession(current);
        speak(current.messages.at(-1)?.text);
      }).catch(() => {});
    }, 700);
    return () => { window.clearInterval(interval); polling.abort(); };
  }, [session, overlay, busy, muted, playback]);

  async function transact(operation: (signal: AbortSignal) => Promise<Session>) {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setNotice("");
    try {
      const next = await operation(current.signal);
      if (!current.signal.aborted) {
        setSession(next);
        return next;
      }
    } catch (error) {
      if (!current.signal.aborted) {
        if (error instanceof Error && error.message === "rehearsal_model_unavailable") throw error;
        setNotice((error as { status?: number }).status === 404
          ? "这次预演会话已结束。可以返回预演星球再试。" : "刚才没有收到回应，可以再试一次。");
      }
    } finally {
      if (controller.current === current) controller.current = null;
      if (!current.signal.aborted) setBusy(false);
    }
  }

  function send(current: Session, action: Action, signal: AbortSignal, text = "") {
    // Older backends can still use the model for text and help with dynamic off.
    if (!dynamic && current.allow_model === undefined) {
      if (action === "text") action = "basic";
      if (action === "help") action = "pause";
    }
    const previous = retry.current;
    const id = previous?.sessionId === current.id && previous.action === action && previous.text === text
      && previous.version === current.version ? previous.id : crypto.randomUUID();
    retry.current = { sessionId: current.id, action, text, version: current.version, id };
    return request(base + "/" + current.id + "/turns", signal, { action, text, version: current.version, turn_id: id })
      .then((next) => { retry.current = null; return next; })
      .catch(async (error: unknown) => {
        if ((error as { status?: number }).status === 409 && !signal.aborted) {
          const fresh = await request(base + "/" + current.id, signal);
          if (fresh.version > current.version) setSession(fresh);
        }
        throw error;
      });
  }

  useEffect(() => {
    if (!initialLaunch?.autoEnter || autoEntered.current) return;
    autoEntered.current = true;
    void enter();
  }, [initialLaunch]);

  async function enter() {
    setCardScanned(false);
    const setup = { scene, difficulty, dynamic, ...(!dynamic && { allow_model: false }) };
    const next = await transact((signal) => request(base, signal, setup));
    if (next) {
      setPage("shop");
      setEditedTip(undefined);
      setCueText(SCENES[scene].defaultCue);
      if (dynamic && !next.model_available && !next.roleplay_available) {
        setNotice("服务端尚未配置智能理解。本次使用基础练习。");
      }
      speak(next.messages[0].text, "clerk", next);
    }
  }

  async function act(action: Action, text = "") {
    if (!session) return false;
    if (!dynamic && session.allow_model === undefined && (action === "text" || action === "basic")
      && /^蛋蛋[，, ]*(?:请)?(?:帮帮我|帮我一下|我需要帮助|我不知道怎么说)(?:吧)?$/.test(text.replace(/^[ ，。！、!,. ？?]+|[ ，。！、!,. ？?]+$/g, ""))) {
      setDraft("");
      suspend("help");
      return true;
    }
    const next = await transact(async (signal) => {
      let current = await send(session, action, signal, text);
      const suspended = pausedAction.current;
      if (suspended && !current.overlay && current.phase !== "ended") {
        current = await send(current, suspended, signal);
        pausedAction.current = null;
      }
      return current;
    }).catch(() => {
      setFailedText(text);
      setDraft(text);
      openOverlay("text");
      setNotice("智能理解暂时不可用。你可以重试，或用基础模式处理这句话。");
      if (pausedAction.current) {
        const kind = pausedAction.current;
        pausedAction.current = null;
        openOverlay(kind);
        void act(kind);
      }
      return undefined;
    });
    if (!next) return false;
    if (action === "retry") {
      setEditedTip(undefined);
      setSaved(undefined);
      setPage("shop");
    }
    if (action === "text" || action === "basic") {
      setDraft("");
      setFailedText("");
      if (next.overlay) {
        openOverlay(next.overlay);
        if (next.overlay === "help" && !isCounter) speak(companionLine, "companion");
      } else if (next.phase !== "ended") {
        if (next.menu_open || next.phase === "confirming") openOverlay(next.menu_open ? "menu" : "confirm");
        else setOverlay(undefined);
        speak(next.messages.at(-1)?.text);
      }
    }
    if (!next.overlay && (action === "resume" || action === "edit" || action === "pay" || action === "collect")) setOverlay(undefined);
    if (!next.overlay && ["confirm", "edit", "pay", "collect"].includes(action)) speak(next.messages.at(-1)?.text);
    if (action === "confirm" && !next.overlay) openOverlay("confirm");
    if (action === "resume") pausedAction.current = null;
    if (next.phase === "ended") {
      stopAudio();
      endedAt.current = new Date();
      overlayTrigger.current = null;
      setOverlay(undefined);
      setPage("recap");
    }
    return true;
  }

  function suspend(kind: "help" | "pause") {
    stopAudio();
    openOverlay(kind);
    if (kind === "help" && !isCounter) speak(companionLine, "companion");
    if (controller.current) pausedAction.current = kind;
    else void act(kind);
  }

  function stopAudio() {
    voice.cancel();
    speech.stop();
  }

  function closeOverlay() {
    if (busy) return;
    if (overlay === "help") stopAudio();
    if (overlay === "restart" || overlay === "exit") {
      setOverlay(session?.overlay ?? undefined);
    } else if (session?.overlay) {
      void act("resume");
    } else {
      pausedAction.current = null;
      setOverlay(undefined);
    }
  }

  function leave(next: "planet" | "prepare") {
    stopAudio();
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setSession(undefined);
    setOverlay(undefined);
    setNotice("");
    setDraft("");
    setFailedText("");
    setSaved(undefined);
    setCardScanned(false);
    setCheckedMic(false);
    setVoiceAllowed(voiceEntry);
    setPlayback(false);
    endedAt.current = null;
    pausedAction.current = null;
    overlayTrigger.current = null;
    retry.current = null;
    setPage(next);
  }

  async function checkMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice("当前浏览器无法使用语音识别，可以直接用文字进入。");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      if (active.current) { setCheckedMic(true); setNotice("麦克风可用。"); }
    } catch {
      if (active.current) setNotice("麦克风暂时不可用，可以直接用文字进入。");
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim() && !composing.current && !busy) void act("text", draft.trim());
  }

  async function keepPlan(tipText?: string) {
    if (saving) return;
    const text = (tipText ?? editedTip ?? session?.review?.suggestion ?? cueText).trim();
    if (!text) return;
    setSaving(true);
    setNotice("");
    try {
      await savePlan({ scene: sceneName, goal: sceneGoal, tip: text });
      setSaved("plan");
      setCueSaved(true);
      setNotice("已保存为现实提示卡，随时可以点「放大给对方看」。");
    } catch { setNotice("这次没有保存成功，可以再试一次。"); }
    finally { setSaving(false); }
  }

  function openCueDrawer(initialText?: string, openFullscreen = false) {
    if (initialText && initialText.trim()) setCueText(initialText.trim());
    setCueLarge(openFullscreen);
    setCueSaved(false);
    openOverlay("cue");
  }

  function handleStageProp(prop: ScenePropItem) {
    if (busy) return;
    if (prop.action === "cue") {
      stopAudio();
      openCueDrawer(prop.text || sceneMeta.defaultCue, true);
      return;
    }
    if (prop.action === "tea-menu") {
      stopAudio();
      openOverlay("menu");
      return;
    }
    if (prop.action === "tea-pay") {
      void act("confirm");
      return;
    }
    if (prop.action === "tea-collect") {
      void act("collect");
      return;
    }
    if (prop.action === "bus-scan") {
      setCardScanned(true);
      void act("text", "我刷乘车码了，滴了一声，2元。");
      return;
    }
    if (prop.action === "say" && prop.text) {
      void act("text", prop.text);
    }
  }

  const subtitle = session?.messages.at(-1)?.text;
  const status = voice.phase === "starting" ? "正在启动语音"
    : voice.phase === "recording" ? "正在听你说" : voice.phase === "processing" ? "正在识别"
      : busy ? "稍等一下" : session?.phase === "preparing" && page === "shop" ? "正在制作饮品" : "";
  const titles = {
    planet: "场景预演",
    prepare: sceneName,
    outside: sceneMeta.outsideTitle,
    shop: sceneName,
    recap: "本次预演",
  };
  const dialogTitles = { menu: "店内菜单", text: `用文字和${role}交流`, history: "本次对话", help: "蛋蛋在这里",
    pause: "休息一下", confirm: "请确认订单", exit: "结束这次预演？", restart: "重新开始预演？", cue: "现实大字提示卡" };
  const soundOn = playback && !muted;
  const clerkState = overlay === "help" || overlay === "pause" ? "idle"
    : voice.phase === "recording" ? "listening" : busy || voice.phase === "processing" ? "thinking"
      : speaking ? "speaking" : session?.phase === "pickup" ? "pickup" : "idle";

  const clerkEmotion = session?.clerk_emotion ?? (session?.phase === "pickup" || session?.phase === "collected" ? "serve" : "smile");
  const clerkArt = paperCutout(sceneMeta.characterFor(difficulty, clerkEmotion));
  const stageBgArt = paperCutout(sceneMeta.bg);
  const modeLabel = session?.mode === "cloud"
    ? "AgentArts 角色扮演"
    : session?.mode === "direct"
      ? "MaaS 直连角色"
      : session?.fallback_reason
        ? `本地回退（${session.fallback_reason}）`
        : "本地基础练习";

  function handleTeaShop3DInteract(id: TeaShopInteractId) {
    if (busy || !session) return;
    if (id === "menu") {
      stopAudio();
      openOverlay("menu");
      return;
    }
    if (id === "egghero") {
      suspend("help");
      return;
    }
    if (session.paid) {
      if (session.phase === "pickup") void act("collect");
      else openOverlay("menu");
      return;
    }
    if (id === "pearl") void act("text", "我要一杯珍珠奶茶，半糖少冰");
    else if (id === "jasmine") void act("text", "我要一杯茉莉奶绿，三分糖去冰");
    else if (id === "lemon") void act("text", "我要一杯柠檬果茶，少冰");
  }

  return <section className={`planet-rehearsal papercraft-immersive paper-planet planet-${page} planet-scene-${scene}${isCounter ? " planet-service-counter" : ""}${reduceSceneMotion || reduceMotion ? " planet-reduce-motion" : ""}`} aria-labelledby="title">
    {page === "planet" ? <div className="planet-map">
      <header className="planet-toolbar">
        <button className="planet-round" type="button" aria-label="返回立体魔法书" onClick={onHome}><Icon name="back" /></button>
        <h1 id="title" tabIndex={-1} ref={heading}>{titles.planet}</h1>
        <div className="planet-tools planet-map-tools">
          <ShopButton onClick={() => openCueDrawer(sceneMeta.defaultCue)}>现实大字提示卡</ShopButton>
        </div>
      </header>
      <div className="planet-lobby">
        <h2>选一个场景，直接开始预演</h2>
        <p>{buddy ? `你的纸偶小伙伴「${buddy.name}」已经准备好了，会陪你一起走进现场。` : "由华为云 AgentArts 角色真实扮演，按你舒服的节奏自由交流，随时可暂停。"}</p>
        <div className="lobby-scenes">{SCENE_ORDER.map((id) => {
          const item = SCENES[id];
          return <button key={id} aria-label={item.title} onClick={() => {
            setScene(id);
            setDifficulty(item.defaultDifficulty);
            setCueText(item.defaultCue);
            leave("prepare");
          }}>
            <img src={paperCutout(item.thumb)} alt="" /><span><strong>{item.title}</strong><small>{item.goal}</small></span><b aria-hidden="true">→</b>
          </button>;
        })}</div>
      </div>
    </div> : <div className="planet-stage" onKeyDown={(event) => {
      if (overlay && event.key === "Escape" && !composing.current && !event.nativeEvent.isComposing) {
        event.preventDefault();
        closeOverlay();
      }
    }}>
      <header className="planet-toolbar">
        <button className="planet-round" type="button" aria-label="返回" disabled={!!overlay}
          onClick={() => {
            if (page === "shop") { stopAudio(); openOverlay("exit"); }
            else if (initialLaunch) onHome();
            else leave("planet");
          }}><Icon name="back" /></button>
        <img src={paperArt("egg")} alt="" />
        <h1 id="title" tabIndex={-1} ref={heading}>{titles[page]}</h1>
        {page === "shop" && <div className="planet-tools">
          <button type="button" className="planet-round" aria-label="本次对话" disabled={!!overlay}
            onClick={() => { stopAudio(); openOverlay("history"); }}><Icon name="history" /></button>
          <button type="button" className="planet-round" aria-label={soundOn ? "关闭声音" : "开启声音"} onClick={() => {
            if (soundOn) speech.stop();
            else {
              setPlayback(true);
              if (overlay === "help" && !isCounter) playLine(companionLine, "companion");
              else if (!overlay) playLine(subtitle);
            }
            setMuted(soundOn);
          }}><Icon name={soundOn ? "sound" : "mute"} /></button>
          <button type="button" className="planet-round" aria-label="暂停设置" disabled={!!overlay} onClick={() => suspend("pause")}><Icon name="pause" /></button>
        </div>}
      </header>
      {page === "shop" && !isTeaShop && <div className="papercraft-backdrop" aria-hidden="true">
        <img className="papercraft-bg-img" src={stageBgArt} alt="" />
      </div>}
      {page === "shop" && isTeaShop && session && (
        <TeaShop3DStage
          role={role}
          subtitle={subtitle ?? ""}
          lastUserText={[...session.messages].reverse().find((m) => m.speaker === "user")?.text}
          modeLabel={modeLabel}
          modeKind={session.mode}
          statusText={status}
          phase={session.phase}
          orderedProducts={session.items.map((item) => item.product)}
          hasItems={Boolean(session.items.length)}
          canMark={session.can_mark}
          clerkEmotion={clerkEmotion}
          speaking={speaking}
          voicePhase={voice.phase}
          busy={busy}
          overlayOpen={Boolean(overlay)}
          helpOpen={overlay === "help"}
          showCaptions={showCaptions}
          soundOn={soundOn}
          reduceMotion={reduceMotion || reduceSceneMotion}
          choices={phrases}
          draft={draft}
          onDraftChange={setDraft}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onSubmitForm={submit}
          onChoosePhrase={(phrase) => {
            if (phrase === "先看看黑板菜单") {
              stopAudio();
              openOverlay("menu");
            } else {
              void act("text", phrase);
            }
          }}
          onInteractProp={handleTeaShop3DInteract}
          onReplayVoice={() => {
            setPlayback(true);
            setMuted(false);
            playLine(subtitle);
          }}
          onMicToggle={() => {
            if (voice.phase === "recording" || voice.phase === "starting") {
              voice.release();
              return;
            }
            if (!canRecord) {
              setNotice("当前浏览器暂不支持语音识别，可以点右侧键盘图标打字交流。");
              return;
            }
            setVoiceAllowed(true);
            speech.stop();
            void voice.start();
          }}
          onMicCancel={voice.cancel}
          onOpenCue={() => { stopAudio(); openCueDrawer(draft || sceneMeta.defaultCue); }}
          onConfirmOrder={() => {
            if (session.phase === "confirming") openOverlay("confirm");
            else void act("confirm");
          }}
          onCollectDrink={() => void act("collect")}
          onEndRehearsal={() => void act("end")}
          onMarkTurn={() => void act("mark").then((marked) => { if (marked) setNotice("已标记这一轮，结束后可以重练。"); })}
        />
      )}
      {page === "shop" && isBus && !overlay && (
        <div className="bus-route-strip" aria-label="17路公交线路图">
          <span className="bus-line-badge">17 路</span>
          <ol className="bus-stops-list">
            {BUS_STOPS.map((stop) => {
              const isTarget = "target" in stop && stop.target;
              return (
                <li key={stop.idx} className={isTarget ? "is-target-stop" : undefined}>
                  <button
                    type="button"
                    disabled={busy}
                    title={isTarget ? "点击向司机确认第四站人民广场东门" : `第 ${stop.idx} 站：${stop.name}`}
                    onClick={() => {
                      if (isTarget) void act("text", "请问是线路图第四个红点、人民广场东门对吧？");
                    }}
                  >
                    <i className="stop-dot" aria-hidden="true" />
                    <span>{stop.idx}. {stop.name}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {page === "shop" && difficulty === "friction" && !overlay && (
        <div className="friction-guard-pill" role="note">
          进阶挑战·误解与摩擦：若感到有压力，随时可点右上角暂停或呼唤蛋蛋。
        </div>
      )}
      {page === "shop" && !isTeaShop && session && <div className="papercraft-clerk-layer" data-emotion={clerkEmotion} data-clerk={clerkState} aria-hidden="true">
        <img className="papercraft-clerk-img" src={clerkArt} alt="" />
      </div>}
      {page === "shop" && !isTeaShop && buddy && !overlay && (
        <aside className="rehearsal-buddy-corner" aria-label={`陪伴小伙伴 ${buddy.name}`}>
          {buddyBubbleOpen && (
            <div className="rehearsal-buddy-bubble" role="status">
              <strong>{buddy.name}</strong>
              <p>{BUDDY_CHEERS[buddyCheerIdx]}</p>
            </div>
          )}
          <button
            type="button"
            className="rehearsal-buddy-btn"
            title={`点一下${buddy.name}获得鼓励`}
            onClick={() => {
              setBuddyBubbleOpen(true);
              setBuddyCheerIdx((i) => (i + 1) % BUDDY_CHEERS.length);
            }}
          >
            <img
              className={reduceMotion || reduceSceneMotion ? "" : `puppet-motion-${buddy.motion}`}
              src={buddy.imageDataUrl}
              alt={buddy.name}
            />
          </button>
        </aside>
      )}
      {page !== "shop" && <img className="venue-art" src={paperCutout(sceneMeta.thumb)} alt="" />}
      <div className="planet-vignette" aria-hidden="true" />
      {page === "prepare" && <section className="planet-narration">
        <p className="planet-line">{sceneGoal}</p>
        <div className="planet-preferences">
          <label>对方回应节奏与难度
            <select
              value={difficulty}
              onChange={(event) => setDifficulty(event.target.value as DifficultyId)}
            >
              {sceneMeta.difficulties.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}（{opt.desc}）</option>
              ))}
            </select>
          </label>
          <label><input type="checkbox" checked={dynamic} onChange={(event) => setDynamic(event.target.checked)} />开启华为云 AgentArts 实时扮演（原话和近期对话会发送给模型服务）</label>
        </div>
        {voiceEntry && <><p>选择语音时，华为云或浏览器语音服务可能会处理录音。你也可以随时打字。</p>
        <ShopButton onClick={() => void checkMicrophone()}>{checkedMic ? "重新测试麦克风" : "测试麦克风"}</ShopButton></>}
        <div className="planet-buttons">
          {voiceEntry && <ShopButton primary onClick={() => { setVoiceAllowed(true); setPlayback(true); setNotice(""); setPage("outside"); }}>开启语音进入</ShopButton>}
          <ShopButton primary={!voiceEntry} onClick={() => { setVoiceAllowed(false); setNotice(""); setPage("outside"); }}>纯文字安静进入</ShopButton>
        </div>
      </section>}
      {page === "outside" && <section className="planet-narration">
        <h2>{sceneMeta.outsideTitle}</h2><p>{busy ? "正在连线现场角色，请稍候…" : "准备好了再开始。"}</p>
        <ShopButton primary disabled={busy} onClick={() => void enter()}>{sceneMeta.cta}</ShopButton>
      </section>}
      {page === "shop" && !isTeaShop && session && <div className="planet-shop-floor" hidden={!!overlay}>
        {!!landmarks.length && (
          <div className="rehearsal-landmarks-bar" aria-label="已确认的关键地标与要点">
            {landmarks.map((lm) => (
              <span key={lm} className="landmark-pill">✓ {lm}</span>
            ))}
          </div>
        )}
        {(() => {
          const lastUser = [...session.messages].reverse().find((m) => m.speaker === "user");
          return lastUser ? <div className="papercraft-user-echo">你刚刚说：{lastUser.text}</div> : null;
        })()}
        <div className={"planet-subtitle" + (showCaptions || !soundOn ? "" : " visually-hidden")}
          aria-live="polite"><span>{role}</span><p>{subtitle}</p></div>
        {!!stageProps.length && <div className="papercraft-bar-props" aria-label="场景可点击道具">
          {stageProps.map((prop) => (
            <button
              key={prop.label}
              type="button"
              className={"bar-prop-btn" + (prop.highlight ? " is-ticket-ready" : "")}
              disabled={busy || (isTeaShop && session.paid && prop.action === "say")}
              onClick={() => handleStageProp(prop)}
            >
              <span className="bar-prop-art" aria-hidden="true">
                <img src={paperCutout(prop.file)} alt="" />
              </span>
              <span className="bar-prop-label">{prop.label}</span>
            </button>
          ))}
        </div>}
        <div className="planet-counter-tools">
          {isTeaShop && (Boolean(session.items.length) || session.phase === "pickup") && (
            <ShopButton onClick={() => { stopAudio(); openOverlay("menu"); }}>查看菜单</ShopButton>
          )}
          <ShopButton onClick={() => { stopAudio(); openCueDrawer(draft || sceneMeta.defaultCue); }}>现实大字提示卡</ShopButton>
          {!isTeaShop && <ShopButton disabled={busy} onClick={() => void act("end")}>结束预演</ShopButton>}
          {session.can_mark && <ShopButton disabled={busy} onClick={() => void act("mark").then((marked) => { if (marked) setNotice("已标记这一轮，结束后可以重练。"); })}>标记这一轮</ShopButton>}
          {session.phase === "pickup" && <ShopButton primary disabled={busy} onClick={() => void act("collect")}>领取饮品</ShopButton>}
          {isTeaShop && session.phase === "ordering" && !!session.items.length && <ShopButton disabled={busy} onClick={() => void act("confirm")}>查看订单</ShopButton>}
          {session.phase === "confirming" && <ShopButton primary onClick={() => openOverlay("confirm")}>确认订单</ShopButton>}
          {session.phase === "collected" && <ShopButton primary disabled={busy} onClick={() => void act("end")}>结束预演</ShopButton>}
        </div>
        <div className="planet-clerk-status" role="status">{status}</div>
        <div className="papercraft-reply-tray" aria-label="回应托盘">
          <div className="papercraft-tray-head">
            <span className={"papercraft-mode-badge" + (session.mode === "cloud" ? " is-cloud" : session.mode === "direct" ? " is-direct" : "")}>
              ● {modeLabel}
            </span>
            <div className="papercraft-quick-chips">
              {phrases.map((phrase) => (
                <button key={phrase} type="button" disabled={busy} onClick={() => void act("text", phrase)}>
                  {phrase}
                </button>
              ))}
            </div>
          </div>
          <form className="papercraft-inline-form" onSubmit={submit}>
            <input
              type="text"
              value={draft}
              maxLength={500}
              disabled={busy}
              placeholder={`直接输入你想对${role}说的话…`}
              onChange={(event) => setDraft(event.target.value)}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
            />
            <button type="submit" className="planet-primary" disabled={busy || !draft.trim()}>发送</button>
            {voiceAllowed && <button className={"planet-mic-btn" + (voice.phase === "recording" ? " is-recording" : "")} type="button"
              aria-label="按住说话" title="按住说话" disabled={busy}
              onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                if (!voiceAllowed || !canRecord) {
                  setNotice(canRecord ? "可从暂停设置启用语音，也可以用文字交流。" : "当前浏览器不支持语音识别，可以用文字交流。");
                  return;
                }
                speech.stop();
                void voice.start();
              }}
              onPointerUp={voice.release} onPointerCancel={voice.cancel} onBlur={() => { if (voice.phase !== "processing") voice.cancel(); }}>
              <Icon name="mic" /><span>{voice.phase === "recording" ? "松开发送" : "按住说话"}</span>
            </button>}
            <button className="planet-round" type="button" aria-label="呼唤蛋蛋" title="呼唤蛋蛋" onClick={() => suspend("help")}>
              <img src={paperArt("egg")} alt="" />
            </button>
          </form>
        </div>
      </div>}
      {page === "recap" && <section className="planet-narration">
        <h2>今天的体验，到这里就好。</h2>
        {!session?.needs_support && (saved === "card" || saved === "both") && <div className="papercraft-stamp-badge">
          <strong>📮 已盖章收入邮册</strong>
          <small>{sceneName} · 纸艺纪念邮票</small>
        </div>}
        {session?.needs_support ? <p>我们先停下预演。如果你或别人可能马上受伤，请联系当地紧急服务，也可以请信任的人陪你。</p>
          : session?.review && <div className="planet-review"><p>你刚才说</p><blockquote>{session.review.source}</blockquote>
            <label>想带到现场的一句话<textarea rows={2} maxLength={600} disabled={saving || saved === "plan" || saved === "both"} value={editedTip ?? session.review.suggestion} onChange={event => setEditedTip(event.target.value)} /></label></div>}
        <div className="planet-buttons">
          {session?.review && <ShopButton disabled={saving || busy} onClick={() => void act("retry")}>从这一轮重练</ShopButton>}
          {!session?.needs_support && <ShopButton disabled={saving || busy} onClick={() => leave("prepare")}>再预演一次</ShopButton>}
          <ShopButton primary disabled={saving} onClick={onHome}>回到立体魔法书</ShopButton>
          {session?.review && <ShopButton disabled={saving || !(editedTip ?? session.review.suggestion).trim()} onClick={() => openCueDrawer(editedTip ?? session.review?.suggestion)}>
            放大给对方看 / 存提示卡
          </ShopButton>}
        </div>
      </section>}
      {notice && !overlay && <p className="planet-notice" role="status">{notice}</p>}
    </div>}
    {overlay && (session || overlay === "cue") && <section key={overlay} className={"planet-inline" + (overlay === "cue" && cueLarge ? " cue-fullscreen-card" : "")} data-overlay={overlay}
      ref={panel} tabIndex={-1} aria-labelledby="planet-inline-title"
      aria-describedby={overlay === "help" ? "planet-companion-line" : undefined}>
      <div className="planet-inline-heading">
        {overlay === "help" && <img src={paperArt("egg")} alt="" />}
        <h2 id="planet-inline-title">{dialogTitles[overlay]}</h2>
        {overlay !== "help" && <button type="button" className="planet-round" aria-label="关闭" disabled={busy} onClick={closeOverlay}><Icon name="close" /></button>}
      </div>
      {notice && <p role="status">{notice}</p>}
      {overlay === "cue" && (
        cueLarge ? (
          <div className="cue-large-view">
            <p className="cue-large-text">{cueText}</p>
            <div className="planet-buttons">
              <ShopButton primary onClick={() => setCueLarge(false)}>收起大字展示</ShopButton>
              <ShopButton onClick={closeOverlay}>回到预演</ShopButton>
            </div>
          </div>
        ) : (
          <div className="cue-editor-view">
            <p>把准备好的这句话放大给店员或工作人员看，也可以存下来备用。</p>
            <label>
              <span className="visually-hidden">提示卡内容</span>
              <textarea
                rows={3}
                maxLength={600}
                value={cueText}
                onChange={(e) => { setCueText(e.target.value); setCueSaved(false); }}
              />
            </label>
            <div className="papercraft-quick-chips">
              {CUE_PRESETS.map((line) => (
                <button key={line} type="button" onClick={() => { setCueText(line); setCueSaved(false); }}>{line}</button>
              ))}
            </div>
            <div className="planet-buttons">
              <ShopButton primary disabled={!cueText.trim()} onClick={() => setCueLarge(true)}>🔍 放大给对方看</ShopButton>
              <ShopButton disabled={saving || !cueText.trim()} onClick={() => void keepPlan(cueText)}>
                {cueSaved ? "已保存提示卡" : "存为提示卡"}
              </ShopButton>
            </div>
          </div>
        )
      )}
      {overlay === "menu" && session && <><ul className="planet-menu">{Object.entries(session.catalog).map(([id, product]) =>
        <li key={id}><strong>{product.name}</strong><span>¥{product.price}</span></li>)}</ul><p>想点哪一杯，可以告诉店员。</p></>}
      {overlay === "text" && <form onSubmit={submit}>
        <label><span className="visually-hidden">{`给${role}的消息`}</span><textarea rows={2} value={draft} maxLength={500} placeholder={phrases[0]}
          onChange={(event) => setDraft(event.target.value)} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }} onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }} /></label>
        <button className="planet-primary" disabled={busy || !draft.trim()}>发送</button>
        <div className="planet-buttons">{phrases.map((phrase) => <ShopButton key={phrase} disabled={busy} onClick={() => setDraft(phrase)}>{phrase}</ShopButton>)}</div>
        {failedText && <ShopButton disabled={busy || !draft.trim()} onClick={() => void act("basic", draft.trim())}>用基础模式发送</ShopButton>}
      </form>}
      {overlay === "history" && session && <ol className="planet-log">{session.messages.map((message, index) => <li key={index}>
        <strong>{message.speaker === "assistant" ? role : "你"}</strong><p>{message.text}</p>
      </li>)}</ol>}
      {overlay === "help" && session && <><p className="planet-line" id="planet-companion-line">{helpLine}</p>
        {!!session.help_suggestions?.length && <div className="papercraft-help-chips" aria-label="蛋蛋给你的可选回应">
          <small>可以直接点一句填入输入框：</small>
          {session.help_suggestions.map((line) => (
            <button key={line} type="button" disabled={busy} onClick={() => {
              setDraft(line);
              void act("resume");
            }}>{line}</button>
          ))}
        </div>}
        <ShopButton primary disabled={busy} onClick={closeOverlay}>准备好了，继续</ShopButton></>}
      {overlay === "pause" && session && <><p>你可以按自己的节奏继续。</p>
        <div className="planet-preferences">
          {voiceEntry && canRecord && <label><input type="checkbox" checked={voiceAllowed} onChange={(event) => setVoiceAllowed(event.target.checked)} />
            {session.speech === "sis" ? "启用语音识别（录音由华为云处理）" : "启用语音识别（浏览器的语音服务可能会处理录音）"}</label>}
          <label><input type="checkbox" checked={reduceSceneMotion} onChange={(event) => setReduceSceneMotion(event.target.checked)} />减少场景动态</label>
          <label><input type="checkbox" checked={showCaptions || !soundOn} disabled={!soundOn}
            onChange={(event) => setShowCaptions(event.target.checked)} />显示角色字幕</label>
        </div>
        <div className="planet-buttons">
          <ShopButton primary disabled={busy} onClick={closeOverlay}>继续预演</ShopButton>
          <ShopButton disabled={busy} onClick={() => setOverlay("restart")}>重新开始</ShopButton>
          <ShopButton disabled={busy} onClick={() => setOverlay("exit")}>结束本次预演</ShopButton>
        </div></>}
      {overlay === "confirm" && session && <><ul className="planet-menu">{session.items.map((item) => <li key={item.product}>
        <span>{session.catalog[item.product].name} × {item.quantity} {[item.sugar, item.ice].filter(Boolean).join(" · ")}</span>
        <span>¥{session.catalog[item.product].price * item.quantity}</span>
      </li>)}</ul><p>总计 ¥{session.total}。这是模拟付款。</p>
        <div className="planet-buttons">
          <ShopButton primary disabled={busy} onClick={() => void act("pay")}>模拟付款</ShopButton>
          <ShopButton disabled={busy} onClick={() => void act("edit")}>与店员确认修改</ShopButton>
        </div></>}
      {(overlay === "exit" || overlay === "restart") && <><p>{overlay === "exit" ? "可以在这里结束，再看看这次体验。"
        : "这次订单会结束，你可以从准备页重新开始。"}</p>
        <div className="planet-buttons">
          <ShopButton disabled={busy} onClick={closeOverlay}>返回</ShopButton>
          <ShopButton primary disabled={busy} onClick={() => {
            const restart = overlay === "restart";
            stopAudio();
            void act("end").then((done) => { if (done && restart) leave("prepare"); });
          }}>{overlay === "exit" ? "结束预演" : "重新开始"}</ShopButton>
        </div></>}
    </section>}
  </section>;
}
