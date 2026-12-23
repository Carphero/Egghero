import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Session } from "../rehearsal-planet";
import type { SketchBuddy } from "./sketchpad";
import "./tea-counter.css";
import { BusTicket, OfficeSlip, TravelFilm, promptFor } from "./practice-sheets";

type Props = {
  pendingLine: string;
  notice: string;
  failedText: string;
  onExit: () => void;
  session: Session;
  busy: boolean;
  overlayOpen: boolean;
  reduceMotion: boolean;
  showCaptions: boolean;
  draft: string;
  setDraft: (text: string) => void;
  voiceEnabled: boolean;
  voicePhase: string;
  status: string;
  buddy?: SketchBuddy;
  onAction: (action: "basic" | "confirm" | "edit" | "pay" | "collect" | "end", text?: string) => Promise<boolean>;
  onSubmit: (e: FormEvent) => void;
  onComposing: (active: boolean) => void;
  onHelp: () => void;
  onReplayVoice: () => void;
  onMicToggle: () => void;
  onMicCancel: () => void;
  onOpenCue: (line?: string) => void;
  onMarkTurn: () => void;
};

const art = import.meta.env.BASE_URL + "art/";
const clips = ["talk", "listen", "register", "serve"] as const;
type Clip = typeof clips[number];
type Item = Session["items"][number];

function ClerkFilm({ clip, turn, paused, still }: { clip: Clip; turn: number; paused: boolean; still: boolean }) {
  const films = useRef<Partial<Record<Clip, HTMLVideoElement>>>({});
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = films.current[clip];
    if (!video) return;
    setFailed(false);
    const reset = () => {
      video.currentTime = still ? (clip === "register" ? 0.4 : 2.4) : 0;
    };
    if (video.readyState) reset();
    else video.addEventListener("loadedmetadata", reset, { once: true });
    return () => video.removeEventListener("loadedmetadata", reset);
  }, [clip, turn, still]);
  useEffect(() => {
    const video = films.current[clip];
    if (!video) return;
    if (!paused && !still && !video.ended) void video.play().catch(() => {});
    else video.pause();
    return () => video.pause();
  }, [clip, turn, paused, still]);
  return <div className="tea-film" aria-hidden="true">
    {clips.map(name => <video key={name} ref={el => { films.current[name] = el ?? undefined; }}
      muted playsInline preload="auto" src={art + "tea-shop-2d/" + name + ".mp4"}
      poster={art + "tea-shop-2d/counter.png"}
      className={name === clip ? "current" : ""}
      onError={() => { if (name === clip) setFailed(true); }} />)}
    {failed && <img src={art + "tea-shop-2d/counter.png"} alt="" />}
  </div>;
}

export function RehearsalDesk(p: Props) {
  const { session: s, busy, onAction } = p;
  const [chat, setChat] = useState(true);
  const [hint, setHint] = useState(false);
  const [done, setDone] = useState<number[]>([]);
  const [example, setExample] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const bus = s.scene === "bus-route";
  const office = s.scene === "service-counter";
  const tea = !bus && !office;
  const riding = !!s.landmarks?.includes("已刷 2 元乘车码");
  const role = bus ? "司机师傅" : office ? "工作人员" : "店员";
  const sheet = bus ? "乘车票" : office ? "办事单" : "点单票";
  const [clue, sample] = promptFor(s);
  const context = bus ? "想去人民广场东门，不确定这趟车到不到。"
    : office ? "第一次来办事，想请对方一步一步讲。"
    : "想点一杯喜欢的饮品，也可以先问问口味。";
  function suggest(line: string) {
    p.setDraft((p.draft.trim() ? p.draft.trimEnd() + " " + line : line).slice(0, 500));
    setChat(true);
    setExample(false);
    setHint(false);
    requestAnimationFrame(() => input.current?.focus());
  }
  useEffect(() => { setExample(false); setHint(false); }, [s.messages.length]);
  const [selection, setSelection] = useState<Item>();
  const log = useRef<HTMLOListElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const recording = p.voicePhase === "recording" || p.voicePhase === "starting";
  const locked = busy || recording || p.voicePhase === "processing";
  const editing = s.phase === "ordering";
  const latest = s.messages.at(-1);
  const last = latest?.text;
  const existing = s.items.find(item => item.product === selection?.product);
  const product = selection && s.catalog[selection.product];
  const phaseLabel = { ordering: "点单", confirming: "核对", preparing: "制作中", pickup: "取餐", collected: "已取餐", ended: "结束" }[s.phase];
  const clip: Clip = s.phase === "pickup" ? "serve" : s.phase === "preparing" || s.phase === "confirming" ? "register"
    : recording || busy || s.phase === "collected" ? "listen" : "talk";
  const orderKey = JSON.stringify(s.items);
  useEffect(() => { setSelection(undefined); }, [orderKey, s.phase]);
  useEffect(() => {
    if (p.draft) setChat(true);
  }, [p.draft]);
  useEffect(() => {
    if (chat && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat, s.messages.length, p.pendingLine, hint, example]);
  useEffect(() => {
    if (body.current) body.current.scrollTop = selection ? body.current.scrollHeight : 0;
  }, [selection?.product, chat, s.phase]);

  function choose(id: string) {
    const item = s.items.find(i => i.product === id);
    setSelection(selection?.product === id ? undefined : item || { product: id, sugar: "", ice: "", quantity: 1 });
  }
  function handOver(remove = false) {
    if (!selection || !product) return;
    const text = remove ? "取消" + product.name : (existing ? "请帮我调整为" : "我要") + selection.quantity +
      "杯" + product.name + [selection.sugar, selection.ice].filter(Boolean).map(x => "，" + x).join("") + "。";
    suggest(text);
  }
  function preference(field: "sugar" | "ice", title: string, values: string[]) {
    if (!selection) return null;
    return <label>{title}<select disabled={locked} value={selection[field]} onChange={e => setSelection({ ...selection, [field]: e.target.value })}>
      <option value="" disabled={!!existing?.[field]}>随店</option>
      {[...new Set([...values, selection[field]])].filter(Boolean).map(v => <option key={v}>{v}</option>)}
    </select></label>;
  }
  return <div className="tea-layout" inert={p.overlayOpen}>
    <section className="tea-scene" aria-label={role + "所在的场景"}>
      {tea ? <ClerkFilm clip={clip} turn={s.messages.length} paused={p.overlayOpen} still={p.reduceMotion} />
        : <TravelFilm office={office} riding={riding} paused={p.overlayOpen} still={p.reduceMotion} />}
      <div className="tea-caption">
        <div><span>{role}</span><button type="button" onClick={p.onReplayVoice} disabled={locked}>听这句话</button></div>
        <p aria-live="polite">{p.showCaptions ? last : "已关闭字幕"}</p>
      </div>
    </section>
    <section className="tea-desk" aria-label={sheet + "和对话"}>
      <div className="tea-paper">
        <div className="tea-tabs">
          <button type="button" aria-pressed={chat} onClick={() => setChat(true)}>对话</button>
          <button type="button" aria-pressed={!chat} disabled={recording || p.voicePhase === "processing"} onClick={() => setChat(false)}>{sheet}</button>
          <span>{tea ? phaseLabel : office ? "窗口" : riding ? "乘车中" : "站台"}</span>
        </div>
        {chat ? <>
          <ol className="tea-log" aria-label="本次对话" ref={log} tabIndex={0}>
            <li className="desk-context">{context}</li>
            {s.messages.map((m, i) => <li key={i}>
              <strong data-user={m.speaker === "user" || undefined}>{m.speaker === "user" ? "我" : role}
                {m.source && <small>{m.source === "cloud" ? "AgentArts" : m.source === "direct" ? "模型直连" : "本地"}</small>}
              </strong>
              <span>{m.text}</span></li>)}
            {p.pendingLine && <li><strong data-user>我</strong><span>{p.pendingLine}</span></li>}
          </ol>
          {hint && <div className="desk-hint">
            <span>{example ? sample : clue}</span>
            <button type="button" disabled={locked} onClick={() => example ? suggest(sample) : setExample(true)}>{example ? "放入输入框" : "看例句"}</button>
          </div>}
          <div className="desk-assist">
            <button type="button" aria-expanded={hint} onClick={() => { setHint(!hint); setExample(false); }}>{hint ? "收起提示" : "给我一点提示"}</button>
            {tea && (s.items.length > 0 || s.menu_open) && <button onClick={() => setChat(false)}>
              {s.phase === "pickup" ? "领取饮品" : s.phase === "confirming" ? "核对并付款" : s.items.length ? "查看订单 · ¥" + s.total : "看菜单"}
            </button>}
            {!tea && s.messages.length > 1 && <button type="button" disabled={busy} onClick={p.onExit}>结束练习</button>}
          </div>
          <form className="tea-form" onSubmit={p.onSubmit}>
            <textarea ref={input} value={p.draft} disabled={recording}
              rows={2} maxLength={500} aria-label={"给" + role + "的消息"} placeholder={busy ? "可以先写下一句…" : "想说什么，都可以写在这里"}
              onChange={event => p.setDraft(event.target.value)}
              onCompositionStart={() => p.onComposing(true)} onCompositionEnd={() => p.onComposing(false)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }} />
            <div className="tea-line">
              {p.voiceEnabled && <button type="button" disabled={busy || p.voicePhase === "processing"} onClick={p.onMicToggle}>
                {recording ? "说完了" : "语音输入"}
              </button>}
              {recording && <button type="button" onClick={p.onMicCancel}>取消</button>}
              <button type="submit" className="tea-primary" disabled={locked || !p.draft.trim()}>发送</button>
            </div>
            {p.failedText && <button type="button" disabled={locked || !p.draft.trim()} onClick={() => void onAction("basic", p.draft.trim())}>仅用本地规则重试</button>}
          </form>
        </> : bus ? <BusTicket session={s} disabled={locked} showCard={p.onOpenCue} suggest={suggest} />
          : office ? <OfficeSlip session={s} disabled={locked} showCard={p.onOpenCue} suggest={suggest}
            done={done} toggle={i => setDone(prev => prev.includes(i) ? prev.filter(n => n !== i) : [...prev, i])} /> : <>
          <div className="tea-menu" ref={body}>
            <div className="tea-kicker">{editing ? "选一杯喜欢的饮品" : "我的饮品"}<span>单价</span></div>
            {Object.entries(s.catalog).map(([id, drink]) => {
              const item = s.items.find(it => it.product === id);
              if (!editing && !item) return null;
              const content = <>
                <img src={art + "papercraft/cutouts/tea-" + id + ".webp"} alt="" />
                <span>{drink.name}{item && <small>{[item.quantity + " 杯", item.sugar, item.ice].filter(Boolean).join(" · ")}</small>}</span>
                <span className="tea-price">¥ {drink.price}</span>
              </>;
              return editing ? <button className="tea-row" type="button" key={id} aria-pressed={selection?.product === id}
                disabled={locked} onClick={() => choose(id)}>{content}<i aria-hidden="true">{selection?.product === id ? "✓" : ""}</i></button>
                : <div className="tea-row" key={id}>{content}</div>;
            })}
            {editing && selection && <div className="tea-flavors">
              <label>杯数<select value={selection.quantity} disabled={locked} onChange={e => setSelection({ ...selection, quantity: Number(e.target.value) })}>
                {Array.from({length: 9}, (_, i) => <option key={i}>{i+1}</option>)}
              </select></label>
              {preference("sugar", "甜度", ["无糖", "三分糖", "半糖", "七分糖", "全糖"])}
              {preference("ice", "冰量", ["去冰", "少冰", "正常冰", "常温", "热的"])}
            </div>}
          </div>
          <div className="tea-checkout">
            {editing && selection && product ? <>
              <div className="tea-line"><span>{product.name} × {selection.quantity}</span><strong>¥ {product.price * selection.quantity}</strong></div>
              <div className="tea-line">
                {existing && <button disabled={locked} onClick={() => handOver(true)}>练习取消</button>}
                <button className="tea-primary" disabled={locked} onClick={() => handOver()}>带到对话里</button>
              </div>
            </> : <>
              {!!s.items.length && <div className="tea-line"><span>合计</span><strong>¥ {s.total}</strong></div>}
              <div className="tea-line">
                {editing && (s.items.length ? <button className="tea-primary" disabled={locked} onClick={() => void onAction("confirm")}>核对订单</button>
                  : <button className="tea-primary" onClick={() => setChat(true)}>先和店员聊聊</button>)}
                {s.phase === "confirming" && <>
                  <button disabled={locked} onClick={() => void onAction("edit")}>改一下</button>
                  <button className="tea-primary" disabled={locked} onClick={() => void onAction("pay")}>模拟付款</button>
                </>}
                {s.phase === "pickup" && <button className="tea-primary" disabled={locked} onClick={() => void onAction("collect")}>接过饮品</button>}
                {s.phase === "collected" && <button className="tea-primary" disabled={locked} onClick={() => void onAction("end")}>结束预演</button>}
              </div>
            </>}
          </div>
        </>}
        <div role="status" className="tea-status">{p.pendingLine ? role + "正在回应…" : p.status || p.notice ||
          ((s.allow_model ?? s.dynamic) && s.roleplay_available
            ? latest?.source === "local" ? "这轮由本地回应，下一句会再尝试连接云端" : "可以接着问，也可以随时改主意"
            : "本地练习")}</div>
        <div className="tea-foot">
          <button type="button" onClick={p.onHelp}><img alt="" src={p.buddy?.imageDataUrl || import.meta.env.BASE_URL + "paper/egg.webp"}/>帮帮我</button>
          <button type="button" disabled={locked} onClick={() => p.onOpenCue()}>提示卡</button>
          {s.can_mark && <button type="button" disabled={locked} onClick={p.onMarkTurn}>标记这轮</button>}
        </div>
      </div>
    </section>
  </div>;
}
