import { useEffect, useRef, useState, type FormEvent } from "react";
import { createSession, sendTurn } from "../api";
import type { Plan } from "../practice-records";
import { Dialog, paperArt, Heading, Notice, quietReplies, useDraft } from "./common";
import { readRecord, saveEntry } from "./records";

type Line = { role: "user" | "egg"; text: string };
const actions = [
  "先停一下，观察现场，想想自己此刻最想确认什么。",
  "可以先打招呼，再把想问的一件事说清楚。也可以把问题写下来给对方看。",
  "听听对方的回答。如果没听清，可以请对方慢一点，或先暂停。",
];
const suggestions = ["你好，我想请问一下，接下来应该怎么做？", "不好意思，可以慢一点再说一次吗？", "我想先考虑一下，谢谢。"];

export function RealitySupport({ onAlbum }: { onAlbum: () => void }) {
  const [plan, setPlan] = useState<Plan | null>();
  const [planError, setPlanError] = useState(false);
  const [cardDialog, setCardDialog] = useState<"show" | "delete">();
  const [quickLine, setQuickLine] = useState<string>();
  const pocketLine = quickLine ?? plan?.tip ?? suggestions[1];
  const [usingPlan, setUsingPlan] = useState(false);
  const [situation, setSituation] = useDraft("support-scene", "");
  const [draft, setDraft] = useDraft("support-chat", "");
  const [note, setNote] = useDraft("support-reflection", "");
  const [phase, setPhase] = useState<"prepare" | "active" | "rest" | "ended">("prepare");
  const [mode, setMode] = useState<"steps" | "phrases" | "rest">("steps");
  const [step, setStep] = useState(0);
  const [messages, setMessages] = useState<Line[]>([]);
  const [session, setSession] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingPlan, setDeletingPlan] = useState(false);
  const turn = useRef<AbortController>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    readRecord<Plan | null>("/api/practice/plan", { signal: controller.signal }).then(setPlan, () => {
      if (!controller.signal.aborted) setPlanError(true);
    });
    return () => { controller.abort(); turn.current?.abort(); };
  }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages]);

  function start() {
    if (!situation.trim()) return;
    setPhase("active");
    setMessages([{ role: "egg", text: "我们可以先从一件小事开始。想停下时，随时都可以休息或结束。" }]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = draft.trim();
    if (!query || phase !== "active" || turn.current) return;
    const controller = new AbortController();
    turn.current = controller;
    const before = messages;
    const sent = [...before, { role: "user", text: query }] satisfies Line[];
    setDraft("");
    setBusy(true);
    setError(false);
    setRetry(false);
    setMessages(sent);
    setStatus("蛋蛋正在准备回复…");
    try {
      const id = session ?? await createSession(controller.signal);
      setSession(id);
      let reply = "";
      let finished = false;
      const quiet = quietReplies();
      for await (const item of sendTurn(id, query, controller.signal)) {
        if (item.type === "error") throw new Error(item.code);
        if (item.type === "completed") setSession(undefined);
        if (item.type === "await_input" || item.type === "completed") finished = true;
        if (item.type === "message_delta") {
          reply += item.text;
          if (!quiet) setMessages([...sent, { role: "egg", text: reply }]);
        }
      }
      if (!finished) throw new Error("incomplete_stream");
      if (quiet) setMessages([...sent, { role: "egg", text: reply }]);
      setStatus("");
    } catch {
      setMessages(before);
      setDraft(query);
      setRetry(true);
      setError(!controller.signal.aborted);
      setStatus(controller.signal.aborted ? "已停止回复，可以重新发送。" : "连接中断，可以重新发送。");
      if (controller.signal.aborted) setSession(undefined);
    } finally { turn.current = null; setBusy(false); }
  }

  async function save() {
    if (saving || saved) return;
    setSaving(true);
    setError(false);
    try {
      await saveEntry("reality", { title: situation.trim().slice(0, 60), text: note.trim() || situation.trim() });
      setSaved(true);
      setNote("");
      setStatus("实践记录已保存。");
    } catch { setError(true); setStatus("保存失败，可以重试。"); }
    finally { setSaving(false); }
  }

  async function removePlan() {
    setDeletingPlan(true);
    try {
      await readRecord("/api/practice/plan", { method: "DELETE" });
      setPlan(null);
      setCardDialog(undefined);
      setQuickLine(undefined);
      if (usingPlan) setSituation("");
      setUsingPlan(false);
      setError(false);
      setStatus("已删除现实提示卡。");
    } catch {
      setError(true);
      setStatus("提示卡删除失败，可以重试。");
    } finally { setDeletingPlan(false); }
  }

  return <div className="support-page">
    <Heading title="现实陪伴" description="在真实场景中，按你自己的节奏试一试"><span className="mode">Mock 模式</span></Heading>
    <section className="pocket-card" aria-label="口袋句卡">
      <div><h2>口袋句卡</h2><p className="pocket-line">{pocketLine}</p>
        <small>{!quickLine && plan ? "来自预演 · " + plan.scene : "现场常用表达"}</small></div>
      <button className="primary" onClick={() => setCardDialog("show")}>放大给对方看</button>
    </section>
    <div className="two-columns">
      <section className="panel support-conversation">
        {phase === "prepare" ? <form className="stack-form" onSubmit={(event) => { event.preventDefault(); start(); }}>
          <label>现在遇到什么场景？<textarea value={situation} rows={4} maxLength={280}
            placeholder="例如，等一下想向新同学打个招呼…" onChange={(event) => {
              setUsingPlan(false); setSituation(event.target.value);
            }} /></label>
          {plan === undefined && !planError && <Notice>正在读取现实提示卡…</Notice>}
          {planError && <Notice error>提示卡读取失败。你仍然可以直接描述当前场景。</Notice>}
          {status && <Notice error={error}>{status}</Notice>}
          {plan && <div className="practice-help"><h2>{plan.scene}</h2><p>{plan.goal}</p>
            <button type="button" onClick={() => { setQuickLine(undefined); setUsingPlan(true); setSituation(plan.goal); }}>使用这张提示卡</button>{" "}
            <button type="button" disabled={deletingPlan} onClick={() => setCardDialog("delete")}>删除提示卡</button></div>}
          <button className="primary" disabled={!situation.trim()}>开始陪伴</button>
        </form> : <>
          <div className="panel-heading"><h2>陪伴对话</h2><span>{phase === "rest" ? "休息中" : phase === "ended" ? "已结束" : "进行中"}</span></div>
          <p className="support-situation">{situation}</p>
          <div className="messages" role="log" aria-label="现实陪伴对话" ref={log}>
            {messages.map((line, index) => <article className={`message-row ${line.role === "user" ? "user" : "assistant"}`} key={index}>
              <strong>{line.role === "user" ? "你" : "蛋蛋"}</strong><p>{line.text}</p>
            </article>)}
          </div>
          {phase === "active" && <form className="chat-form" onSubmit={submit}><label htmlFor="support-message">想和蛋蛋说些什么？</label>
            <textarea id="support-message" rows={2} maxLength={2000} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
            <button className="primary" disabled={busy || !draft.trim()}>{retry ? "重新发送" : "发送消息"}</button>
            {busy && <button type="button" onClick={() => turn.current?.abort()}>停止生成</button>}
          </form>}
          {status && <Notice error={error}>{status}</Notice>}
          {phase === "rest" && <p>需要时可以多休息一会儿，准备好再继续。</p>}
          {phase !== "ended" ? <div className="ui-actions">
            <button onClick={() => {
              if (phase === "rest") setPhase("active");
              else { turn.current?.abort(); setPhase("rest"); }
            }}>{phase === "rest" ? "继续陪伴" : "暂时休息"}</button>
            <button onClick={() => { turn.current?.abort(); setPhase("ended"); }}>结束陪伴</button>
          </div> : <div className="stack">
            <label>这次想记下什么？（可选）<textarea rows={2} maxLength={2000} value={note} disabled={saved}
              onChange={(event) => setNote(event.target.value)} /></label>
            <div className="ui-actions">
              {saved ? <button className="primary" onClick={onAlbum}>去邮册查看实践记录</button>
                : <button className="primary" disabled={saving} onClick={() => void save()}>{saving ? "保存中…" : "保存实践记录"}</button>}
              <button disabled={busy || saving} onClick={() => {
                setPhase("prepare"); setSaved(false); setSession(undefined); setStatus(""); setError(false);
                setDraft(""); setNote(""); setStep(0); setMode("steps"); setUsingPlan(false);
              }}>新的陪伴</button>
            </div>
          </div>}
        </>}
      </section>
      <aside className="panel support-tools">
        <div className="support-banner"><img src={paperArt("egg")} alt="" /><div><h2>实时支持</h2><p>可以先做一件顺手的小事。</p></div></div>
        <div className="ui-actions" role="group" aria-label="陪伴工具">
          <button aria-pressed={mode === "steps"} onClick={() => setMode("steps")}>行动提示</button>
          <button aria-pressed={mode === "phrases"} onClick={() => setMode("phrases")}>话术建议</button>
          <button aria-pressed={mode === "rest"} onClick={() => setMode("rest")}>情绪安抚</button>
        </div>
        {mode === "steps" ? <div className="tool-content"><h3>第 {step + 1} 步 · 共 {actions.length} 步</h3><p>{step === 0 && usingPlan && phase !== "prepare" && plan?.tip ? plan.tip : actions[step]}</p>
          <div className="ui-actions"><button disabled={step === 0} onClick={() => setStep(step - 1)}>上一步</button>
            <button disabled={step === actions.length - 1} onClick={() => setStep(step + 1)}>下一步</button></div>
        </div> : mode === "phrases" ? <div className="tool-content"><h3>可以参考的说法</h3>
          <div className="phrase-list">{suggestions.map(phrase => <button key={phrase} aria-pressed={pocketLine === phrase} onClick={() => { setQuickLine(phrase); setCardDialog("show"); }}>{phrase}</button>)}</div>
        </div> : <div className="tool-content"><h3>按自己的节奏缓一缓</h3><p>可以慢慢呼气，看看身边一件熟悉的东西。准备好了再决定要不要继续。</p></div>}
      </aside>
    </div>
    {cardDialog === "show" && <Dialog title="给你看一句话" close={() => setCardDialog(undefined)}>
      <p className="show-line">{pocketLine}</p><button onClick={() => setCardDialog(undefined)}>收起句卡</button>
    </Dialog>}
    {cardDialog === "delete" && <Dialog title="删除这张现实提示卡？" busy={deletingPlan} close={() => setCardDialog(undefined)}>
      <p>{plan?.tip}</p><div className="ui-actions"><button disabled={deletingPlan} onClick={() => setCardDialog(undefined)}>保留</button>
        <button className="danger-button" disabled={deletingPlan} onClick={() => void removePlan()}>确认删除</button></div>
      {error && <Notice error>{status}</Notice>}
    </Dialog>}
  </div>;
}
