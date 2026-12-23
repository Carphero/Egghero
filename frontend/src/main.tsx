import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { createSession, sendTurn, type ChatMode } from "./api";
import "./ui/typography.css";
import "./style.css";
import { RehearsalPlanet } from "./rehearsal-planet";
import { supportsRecognition, useRehearsalVoice } from "./rehearsal-voice";
import { Icon, navigation, type View } from "./ui/home";
import { Book3DLanding } from "./ui/book3d-landing";
import { inferLaunchFromText, type LaunchPayload } from "./scenes-catalog";
import { MagicSketchpad, type SketchBuddy } from "./ui/sketchpad";
import { Heading, Notice, quietReplies, useDraft, usePreference } from "./ui/common";

type Status = "ready" | "sending" | "receiving" | "waiting" | "complete" | "failed" | "stopped";
type Message = { id: string; role: "user" | "assistant"; text: string };

const cutout = (file: string) => `${import.meta.env.BASE_URL}art/papercraft/cutouts/${file}`;

const statusLabels: Record<Status, string> = {
  ready: "可以开始",
  sending: "蛋蛋正在准备回复…",
  receiving: "正在接收",
  waiting: "可以继续聊",
  complete: "本轮已完成",
  failed: "发送失败",
  stopped: "已停止回复，可以重新发送",
};

const companionModeLabels: Record<ChatMode, string> = {
  cloud: "AgentArts 蛋蛋（云端）",
  direct: "MaaS 直连蛋蛋",
  mock: "本地 Mock 模拟",
};

function App() {
  const [view, setView] = useState<View>(() => {
    switch (new URLSearchParams(location.search).get("preview")) {
      case "selector-chat":
      case "chat":
        return "chat";
      case "sketch":
        return "sketch";
      case "island":
      case "tea":
      case "rehearsal":
        return "rehearsal";
      default:
        return "book";
    }
  });
  const [status, setStatus] = useState<Status>("ready");
  const [chatMode, setChatMode] = useState<ChatMode>("mock");
  const [draft, setDraft] = useDraft("chat", "");
  const [largeType, setLargeType] = usePreference("large-type", false);
  const [reduceMotion, setReduceMotion] = usePreference("reduce-motion", false);
  const [contrast, setContrast] = usePreference("contrast", false);
  // Global voice input enabled by default!
  const [voiceEntry, setVoiceEntry] = usePreference("voice-entry", true);
  const main = useRef<HTMLElement>(null);
  const previousView = useRef(view);
  const [messages, setMessages] = useState<Message[]>([]);
  const [session, setSession] = useState<string>();
  const [error, setError] = useState("");
  const [voiceNotice, setVoiceNotice] = useState("");
  const [buddies, setBuddies] = useState<SketchBuddy[]>([]);
  const [activeBuddy, setActiveBuddy] = useState<SketchBuddy>();
  const [planetLaunch, setPlanetLaunch] = useState<LaunchPayload | undefined>(() =>
    new URLSearchParams(location.search).get("preview") === "tea"
      ? { scene: "tea-shop", difficulty: "direct", dynamic: true, autoEnter: true }
      : undefined
  );
  const [rehearsalEntry, setRehearsalEntry] = useState(0);
  const [invitation, setInvitation] = useState<{
    stage: "describe" | "confirm" | "invite";
    situation: string;
  }>();
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const messageList = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController>(null);

  const chatVoice = useRehearsalVoice(
    (transcript) => {
      setDraft((prev) => (prev ? `${prev} ${transcript}` : transcript));
      setVoiceNotice("已转写语音，确认后点发送即可。");
      messageInput.current?.focus();
    },
    setVoiceNotice,
  );

  const sending = status === "sending" || status === "receiving";
  const complete = status === "complete";
  const fullImmersion = view === "book" || view === "rehearsal";

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const mode = data?.companion?.active_mode ?? data?.mode;
        if (mode === "cloud" || mode === "direct" || mode === "mock") setChatMode(mode);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [view]);

  useLayoutEffect(() => {
    const list = messageList.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, view]);

  useLayoutEffect(() => {
    if (fullImmersion) window.scrollTo({ top: 0, behavior: "instant" });
  }, [fullImmersion, rehearsalEntry]);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("large-text", largeType);
    document.documentElement.classList.toggle("strong-contrast", contrast);
  }, [largeType, contrast]);

  useLayoutEffect(() => {
    document.title = navigation[view] + " · 蛋蛋 EggHero";
    if (previousView.current !== view) {
      window.scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
      previousView.current = view;
    }
  }, [view]);

  function registerBuddy(next: SketchBuddy) {
    setActiveBuddy(next);
    setBuddies((prev) => {
      const idx = prev.findIndex((b) => b.imageDataUrl === next.imageDataUrl);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = next;
        return copy;
      }
      return [...prev, next];
    });
  }

  function reset() {
    setStatus("ready");
    setSession(undefined);
    setMessages([]);
    setError("");
    setVoiceNotice("");
    setDraft("");
    setInvitation(undefined);
  }

  function openRehearsal(launch?: LaunchPayload) {
    setPlanetLaunch(launch);
    setRehearsalEntry((entry) => entry + 1);
    setView("rehearsal");
  }

  function navigate(next: View) {
    if (next === "rehearsal") openRehearsal(undefined);
    else setView(next);
  }

  async function sendCompanionQuery(rawQuery: string) {
    const query = rawQuery.trim();
    if (!query || request.current || complete) return;
    const controller = new AbortController();
    request.current = controller;
    setStatus("sending");
    setError("");
    setVoiceNotice("");
    setDraft("");
    const turnId = crypto.randomUUID();
    setMessages((items) => [...items, { id: turnId, role: "user", text: query }]);
    try {
      const id = session ?? (await createSession(controller.signal));
      setSession(id);
      let next: Status | undefined;
      const quiet = quietReplies();
      const buffered = new Map<string, string>();
      for await (const event of sendTurn(id, query, controller.signal)) {
        if (event.mode) setChatMode(event.mode);
        if (event.type === "error") throw new Error(event.code);
        if (event.type === "await_input") next = "waiting";
        if (event.type === "completed") next = "complete";
        if (event.type === "message_delta") {
          setStatus("receiving");
          const messageId = `${turnId}/${event.messageId}`;
          if (quiet) {
            buffered.set(messageId, (buffered.get(messageId) ?? "") + event.text);
            continue;
          }
          setMessages((items) => {
            if (items.some((item) => item.id === messageId)) {
              return items.map((item) =>
                item.id === messageId ? { ...item, text: item.text + event.text } : item,
              );
            }
            return [...items, { id: messageId, role: "assistant", text: event.text }];
          });
        }
      }
      if (!next) throw new Error("incomplete_stream");
      if (buffered.size) {
        setMessages((items) => [
          ...items,
          ...Array.from(buffered, ([id, text]) => ({ id, text, role: "assistant" as const })),
        ]);
      }
      setStatus(next);
      if (/^(?:我)?(?:想|要)(?:先)?(?:练习|预演)/u.test(query)) {
        setInvitation({ stage: "invite", situation: query });
      } else if (invitation?.stage === "describe") {
        setInvitation(/^(?:算了|不想说|先不说|先聊到这里|聊别的|跳过)/u.test(query)
          ? undefined
          : { stage: "confirm", situation: query.slice(0, 280) });
      } else if (
        !invitation
        && /(?:店员|开口|取餐|买奶茶|点单|结账|办事|窗口|流程)/u.test(query)
        && /(?:不太顺心|紧张|不舒服|困惑|不知道怎么说|不知道怎么回答|怕)/u.test(query)
      ) {
        setInvitation({ stage: "confirm", situation: query.slice(0, 280) });
      }
    } catch (failure) {
      const stopped = controller.signal.aborted;
      if (stopped) setSession(undefined);
      setStatus(stopped ? "stopped" : "failed");
      setDraft(query);
      setMessages((items) => items.filter((item) => item.id !== turnId && !item.id.startsWith(`${turnId}/`)));
      if (!stopped) {
        setError(
          failure instanceof Error && failure.message === "upstream_timeout"
            ? "回复超时了。你可以修改消息后再试一次。"
            : "连接中断。请重试或新建对话。",
        );
      }
    } finally {
      request.current = null;
    }
  }

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    await sendCompanionQuery(draft);
  }

  return (
    <div
      className={`app-shell ${fullImmersion ? "planet-shell" : ""} ${largeType ? "large-text" : ""} ${reduceMotion ? "reduce-motion" : ""}`}
    >
      <a className="skip" href="#main-content">跳到主要内容</a>

      {/* Sub-views only: clean minimal return-to-book bar (ZERO top bar on Magic Book landing!) */}
      {!fullImmersion && (
        <header className="site-header" style={{ borderBottom: 0, boxShadow: "0 4px 18px rgba(120, 88, 48, 0.08)" }}>
          <div className="masthead">
            <button type="button" className="brand" onClick={() => navigate("book")} aria-label="返回立体魔法书">
              <img src={cutout("egghero-standee.webp")} alt="" />
              <span><strong>‹ 返回魔法书</strong><small>EggHero 蛋蛋</small></span>
            </button>
            <nav aria-label="快捷切换">
              {(["sketch", "chat", "settings"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={"nav-" + item}
                  aria-current={view === item ? "page" : undefined}
                  onClick={() => navigate(item)}
                >
                  <Icon name={item} />
                  {navigation[item]}
                </button>
              ))}
            </nav>
          </div>
        </header>
      )}

      <main id="main-content" ref={main} tabIndex={-1} aria-labelledby="title">
        {view === "book" ? (
          <Book3DLanding
            reduceMotion={reduceMotion}
            buddies={buddies}
            activeBuddy={activeBuddy}
            onSelectBuddy={(b) => setActiveBuddy(b)}
            onNavigate={navigate}
            onEnterScene={(payload) => openRehearsal(payload)}
          />
        ) : view === "rehearsal" ? (
          <RehearsalPlanet
            voiceEntry={voiceEntry}
            reduceMotion={reduceMotion}
            buddy={activeBuddy}
            initialLaunch={planetLaunch}
            key={rehearsalEntry}
            onHome={() => setView("book")}
          />
        ) : view === "sketch" ? (
          <MagicSketchpad
            reduceMotion={reduceMotion}
            activeBuddy={activeBuddy}
            onBuddyCreated={registerBuddy}
            onBringToRehearsal={(nextBuddy) => {
              registerBuddy(nextBuddy);
              openRehearsal(undefined);
            }}
            onReturnToBook={(nextBuddy) => {
              if (nextBuddy) registerBuddy(nextBuddy);
              setView("book");
            }}
          />
        ) : view === "settings" ? (
          <>
            <Heading title="设置" description="所有感官与无障碍设置在魔法书、魔法画板、场景预演和支持对话中同步生效。" />
            <section className="panel settings-panel">
              <h2>显示与感官友好</h2>
              {([
                ["放大文字", "让正文和按钮文字更大。", largeType, setLargeType],
                ["增强对比度", "加深文字和控件的边框。", contrast, setContrast],
                ["减少动态效果", "跳过画板星空开场与纸偶动画，翻页与推门改为静态直切，聊天回复整段显示。", reduceMotion, setReduceMotion],
                ["启用语音输入（默认开启）", "在场景预演和支持对话输入框旁显示「按住说话」按钮。", voiceEntry, setVoiceEntry],
              ] as const).map(([label, detail, checked, change]) => (
                <label key={label}>
                  <span><strong>{label}</strong><small>{detail}</small></span>
                  <input type="checkbox" checked={checked} onChange={(event) => change(event.target.checked)} />
                </label>
              ))}
            </section>
          </>
        ) : (
          <section className="conversation-panel" aria-label="蛋蛋支持对话">
            <header className="conversation-header">
              <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                <h1 id="title" style={{ fontSize: "clamp(1.6rem, 3vw, 2.2rem)" }}>支持对话</h1>
                <span className={`papercraft-mode-badge ${chatMode === "cloud" ? "is-cloud" : chatMode === "direct" ? "is-direct" : ""}`}>
                  ● {companionModeLabels[chatMode]}
                </span>
              </div>
              <button type="button" className="reset" onClick={reset} disabled={sending}>新建对话</button>
            </header>
            <div ref={messageList} className="messages" role="region" aria-label="对话消息" tabIndex={0}>
              {messages.length === 0 && (
                <div className="chat-empty">
                  <img src={cutout("egghero-standee.webp")} alt="EggHero 蛋蛋" style={{ width: "6.5rem" }} />
                  <p>慢慢来，不用急着组织完整的话。可以打字，也可以直接按住麦克风说话。</p>
                  <div className="ui-actions" aria-label="聊天开头">
                    {[
                      "今天想去买奶茶但有点紧张，能给我一句提示卡吗？",
                      "我想练习去奶茶店点单。",
                      "我想练习在办事窗口请对方慢一点。",
                    ].map((line) => (
                      <button type="button" key={line} onClick={() => void sendCompanionQuery(line)}>{line}</button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((message) => (
                <article
                  aria-label={message.role === "user" ? "你的消息" : "蛋蛋的回复"}
                  className={`message-row ${message.role}`}
                  key={message.id}
                >
                  <strong>{message.role === "user" ? "你" : "蛋蛋"}</strong>
                  <p className="message-bubble">{message.text}</p>
                </article>
              ))}
            </div>

            {invitation && (
              <aside className="practice-help chat-rehearsal-invitation" aria-label="预演邀请">
                {invitation.stage === "confirm" ? (
                  <>
                    <p>我记下了你刚才聊到的困扰情境，确认一下就可以直接带入场景预演：</p>
                    <label htmlFor="chat-situation">要练习的情境</label>
                    <textarea
                      id="chat-situation"
                      rows={2}
                      maxLength={280}
                      value={invitation.situation}
                      onChange={(event) => setInvitation({ ...invitation, situation: event.target.value })}
                    />
                    <div className="scene-controls">
                      <button
                        type="button"
                        className="scene-action primary"
                        disabled={!invitation.situation.trim()}
                        onClick={() => {
                          const launch = inferLaunchFromText(invitation.situation);
                          setInvitation(undefined);
                          openRehearsal(launch);
                        }}
                      >
                        确认并带入场景预演 →
                      </button>
                      <button type="button" className="scene-action" onClick={() => setInvitation(undefined)}>
                        继续聊天
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p>准备好把「{invitation.situation}」带进场景里轻松练一遍吗？</p>
                    <div className="scene-controls">
                      <button
                        type="button"
                        className="scene-action primary"
                        onClick={() => {
                          const launch = inferLaunchFromText(invitation.situation);
                          setInvitation(undefined);
                          openRehearsal(launch);
                        }}
                      >
                        一键进入场景预演 →
                      </button>
                      <button type="button" className="scene-action" onClick={() => setInvitation(undefined)}>
                        先继续聊
                      </button>
                    </div>
                  </>
                )}
              </aside>
            )}

            <div className="composer" style={{ marginTop: "0.75rem", padding: "0.85rem" }}>
              <div className="composer-state">
                <span role="status" className="status">
                  {chatVoice.phase === "recording" ? "正在听你说，松开结束…" : status !== "ready" ? statusLabels[status] : ""}
                </span>
              </div>
              <form onSubmit={submit}>
                <label htmlFor="message" className="visually-hidden">和蛋蛋聊一聊</label>
                <textarea
                  ref={messageInput}
                  id="message"
                  rows={1}
                  maxLength={2000}
                  placeholder={complete ? "点击「新建对话」即可继续" : "和蛋蛋聊一聊，或按住右边麦克风说话…"}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  disabled={sending || complete}
                />
                {voiceEntry && (
                  <button
                    type="button"
                    className={"voice-hold-btn" + (chatVoice.phase === "recording" ? " is-recording" : "")}
                    disabled={sending || complete}
                    aria-label="按住说话"
                    onPointerDown={(event) => {
                      if (!event.isPrimary || event.button !== 0) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      if (!supportsRecognition) {
                        setVoiceNotice("当前浏览器暂不支持语音识别，可以直接打字。");
                        return;
                      }
                      void chatVoice.start();
                    }}
                    onPointerUp={chatVoice.release}
                    onPointerCancel={chatVoice.cancel}
                  >
                    <Icon name="mic" />
                    <span>{chatVoice.phase === "recording" ? "松开完成" : "按住说话"}</span>
                  </button>
                )}
                <button type="submit" className="send" aria-label="发送" disabled={sending || complete || !draft.trim()}>
                  {status === "failed" || status === "stopped" ? "重新发送" : "发送"}
                </button>
                {sending && <button type="button" onClick={() => request.current?.abort()}>停止生成</button>}
              </form>
              {voiceNotice && <Notice>{voiceNotice}</Notice>}
              {error && <Notice error>{error}</Notice>}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<App />);
