import { useEffect, useReducer, useRef, useState, type FormEvent } from "react";
import { scenePicture, scenes, type Scene } from "./scenes";
import { saveCard, savePlan } from "./practice-records";
import { Heading, useDraft } from "./ui/common";
import {
  createTemporaryScene, difficulties, difficultyDetails, practiceReducer, prepare, supportNote,
  type Difficulty, type Practice,
} from "./rehearsal-state";

export type PracticeBookmark = { scene: Scene; progress: Practice };

export function Rehearsal({ onHome, onAlbum, onSupport, initialScene, resume, remember }: {
  onHome: () => void; onAlbum: () => void; onSupport: () => void; initialScene?: Scene;
  resume?: Practice; remember: (bookmark: PracticeBookmark | undefined) => void;
}) {
  const [scene, setScene] = useState(initialScene);
  const [initialProgress, setInitialProgress] = useState(resume);
  const [custom, setCustom] = useState(false);
  const [category, setCategory] = useState("全部");
  const [showGuidance, setShowGuidance] = useState(false);
  const selectedId = useRef(initialScene?.id);
  const sceneButtons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (!scene && !custom && selectedId.current) {
      sceneButtons.current.get(selectedId.current)?.focus();
    }
  }, [scene, custom]);

  if (scene) {
    return <ScenePractice scene={scene} resume={initialProgress} remember={remember} onBack={() => { setScene(undefined); setInitialProgress(undefined); }} onHome={onHome}
      onAlbum={onAlbum} onSupport={onSupport} />;
  }
  if (custom) {
    return <CustomScene onBack={() => setCustom(false)} onReady={(goal, role) => {
      setCustom(false);
      selectedId.current = "temporary";
      setScene(createTemporaryScene(goal, role));
    }} />;
  }
  const groups: Record<string, string[]> = {
    "日常生活": ["tea-shop", "supermarket", "restaurant", "convenience"],
    "社交交流": ["campus", "event"],
    "公共场景": ["bus", "hospital", "library", "parcel"],
  };
  const featured = scenes[0];
  return <>
    <Heading title="情境预演" description="提前练习社交情境，按你自己的节奏来" />
    <div className="scene-picker">
    <section className="panel"><h2>选择情境</h2>
    <div className="ui-actions" role="group" aria-label="场景分类">
      {["全部", ...Object.keys(groups)].map((group) => <button type="button" key={group} aria-pressed={category === group}
        onClick={() => setCategory(group)}>{group}</button>)}
    </div>
    <ul className="scene-list" aria-label="预演情境">
      {scenes.filter((item) => category === "全部" || groups[category].includes(item.id)).map((item) => <li key={item.id}>
        <button ref={(node) => {
          if (node) sceneButtons.current.set(item.id, node);
          else sceneButtons.current.delete(item.id);
        }} onClick={() => {
          selectedId.current = item.id;
          setScene(item);
        }}><img src={scenePicture(item.id)} alt="" />
          <b>{item.id === "convenience" ? "雨夜便利店" : item.title}</b></button>
      </li>)}
    </ul>
    <button ref={(node) => {
      if (node) sceneButtons.current.set("temporary", node);
      else sceneButtons.current.delete("temporary");
    }} onClick={() => {
      selectedId.current = "temporary";
      setCustom(true);
    }}>自定义预演</button>
    </section>
    <aside className="panel scene-picker-art">
      <img src={scenePicture(featured.id)} alt="" />
      <div className="scene-feature-desktop"><h2>{featured.title}</h2><p>{featured.goal}</p>
        <button className="primary" onClick={() => { selectedId.current = featured.id; setCategory("全部"); setScene(featured); }}>了解这个情境</button></div>
      <div className="scene-feature-mobile"><h2>选择一个情境</h2><p>按自己的节奏开始预演。</p></div>
    </aside>
    <aside className="panel scene-picker-guidance">
      <div className="ui-actions" role="group" aria-label="预演侧栏">
        <button type="button" aria-pressed={!showGuidance} onClick={() => setShowGuidance(false)}>模拟对话</button>
        <button type="button" aria-pressed={showGuidance} onClick={() => setShowGuidance(true)}>指导建议</button>
      </div>
      {showGuidance ? <div className="practice-help"><h2>取餐小贴士</h2><p>{featured.turns[0].hint}</p></div>
        : <div className="message-row"><strong>{featured.role}</strong><p>{featured.turns[0].line}</p></div>}
    </aside>
    <section className="panel scene-picker-steps"><h2>预演流程</h2>
      <ol><li>了解情境</li><li>确认角色</li><li>模拟对话</li><li>练习回顾</li></ol>
    </section>
    </div>
  </>;
}

function CustomScene({ onBack, onReady }: { onBack: () => void; onReady: (goal: string, role: string) => void }) {
  const [goal, setGoal] = useState("");
  const [role, setRole] = useState("");
  return <section className="scene-practice">
    <button className="scene-back" onClick={onBack}>← 场景列表</button>
    <h1 id="title">自定义预演</h1>
    <p>简单写下想练的事，再告诉蛋蛋要扮演谁。</p>
    <form className="practice-form" onSubmit={(event) => {
      event.preventDefault();
      if (goal.trim() && role.trim()) onReady(goal.trim(), role.trim());
    }}>
      <label>你想练习什么？
        <textarea autoFocus required rows={3} maxLength={280} value={goal}
          onChange={(event) => setGoal(event.target.value)} placeholder="例如，请老师批准明天的事假" />
      </label>
      <label>你想和谁对话？
        <input required maxLength={24} value={role}
          onChange={(event) => setRole(event.target.value)} placeholder="例如，老师" />
      </label>
      <button className="scene-action primary" disabled={!goal.trim() || !role.trim()}>确认情境</button>
    </form>
  </section>;
}

function ScenePractice({ scene, onBack, onHome, onAlbum, onSupport, resume, remember }: {
  scene: Scene; onBack: () => void; onHome: () => void; onAlbum: () => void; onSupport: () => void;
  resume?: Practice; remember: (bookmark: PracticeBookmark | undefined) => void;
}) {
  const [state, dispatch] = useReducer(practiceReducer.bind(null, scene), resume, progress => progress ?? prepare());
  const [draft, setDraft] = useDraft("rehearsal-" + scene.id, "");
  const [editedTip, setEditedTip] = useState<string>();
  const [feedback, setFeedback] = useState("");
  const [showFeedback, setShowFeedback] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveStatus, setSaveStatus] = useState({ busy: false, card: false, plan: false, message: "" });
  const run = useRef(crypto.randomUUID());
  const endedAt = useRef<Date>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const focusTarget = useRef<HTMLElement>(null);
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const inStore = scene.id === "convenience";
  const sceneTitle = inStore ? "雨夜便利店" : scene.title;
  const temporary = scene.id === "temporary";
  const { phase, difficulty, messages, prompt } = state;
  const live = phase === "role" || phase === "help" || phase === "paused";
  const hasStuckMark = state.stuckStep !== null;
  useEffect(() => {
    if (live) remember({ scene, progress: state });
    else if (phase === "review" || phase === "ended") remember(undefined);
  }, [live, phase, remember, scene, state]);
  const markedHere = state.stuckStep === state.step;
  const storeActions = phase === "prepare" || phase === "role";
  const outside = phase === "help" || phase === "paused";
  const status = {
    prepare: "先观察环境", role: "等你回应", help: "场外求助",
    paused: "已暂停", review: "预演已结束", ended: "预演已结束",
  }[phase];

  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (phase === "role") composer.current?.focus();
    if (phase === "help") focusHeading.current?.focus();
    if (phase === "paused" || phase === "review") {
      focusTarget.current?.focus();
    }
    if (phase === "review") endedAt.current ??= new Date();
  }, [phase]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || phase !== "role") return;
    dispatch({ type: "reply", text: draft });
    setDraft("");
    setNotice("");
  }

  function restart() {
    remember(undefined);
    setEditedTip(undefined);
    run.current = crypto.randomUUID();
    endedAt.current = null;
    setSaveStatus({ busy: false, card: false, plan: false, message: "" });
    setDraft("");
    setFeedback("");
    setShowFeedback(false);
    setNotice("");
    dispatch({ type: "restart" });
    title.current?.focus({ preventScroll: true });
  }

  function retryStuck() {
    setEditedTip(undefined);
    run.current = crypto.randomUUID();
    endedAt.current = null;
    setSaveStatus({ busy: false, card: false, plan: false, message: "" });
    setDraft("");
    setFeedback("");
    setShowFeedback(false);
    setNotice("已从标记的环节重新开始。");
    dispatch({ type: "retry-stuck" });
    composer.current?.focus();
  }

  function markStep() {
    dispatch({ type: "mark-stuck" });
    setNotice("已标记这个环节。现在或回顾时都可以从这里重练。");
  }

  function useCashier() {
    if (phase === "prepare") {
      dispatch({ type: "start" });
    } else if (state.step > 0 || state.variationPending) {
      dispatch({ type: "help" });
    } else if (prompt?.choices[0]) {
      if (!draft.trim()) {
        setDraft(prompt.choices[0]);
        setNotice("已填入一句参考说法，你可以修改再发送。");
      }
      composer.current?.focus();
    }
  }

  const takeaway = editedTip ?? [...messages].reverse().find(message => message.speaker === "user")?.text.slice(0, 600)
    ?? scene.turns[state.step].choices[0];

  async function save(kind: "card" | "plan") {
    const runId = run.current;
    if (saveStatus.busy) return;
    setSaveStatus(previous => ({ ...previous, busy: true, message: "" }));
    try {
      if (kind === "card") {
        await saveCard(runId, scene, sceneTitle, endedAt.current ?? new Date(), feedback);
      } else {
        await savePlan({ scene: sceneTitle, goal: scene.goal, tip: takeaway.trim() });
      }
      if (run.current === runId) setSaveStatus(previous => ({ ...previous, busy: false, [kind]: true,
        message: kind === "card" ? "预演纪念卡已保存到我的邮册。" : "这次的提示卡已保存到现实陪伴。" }));
    } catch {
      if (run.current === runId) setSaveStatus(previous => ({ ...previous, busy: false, message: "保存失败，可以再试一次。" }));
    }
  }

  const difficultyPicker = <label className="practice-difficulty">
    <span>难度</span>
    <select value={difficulty} onChange={(event) => {
      dispatch({ type: "difficulty", value: event.target.value as Difficulty });
      if (phase === "role" || phase === "help") setNotice("已调整难度，当前这轮继续保留。");
    }}>
      {Object.entries(difficulties).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>;

  const markControl = markedHere
    ? <p className="stuck-marked-note">✓ 已标记，回顾时可以重练这个环节</p>
    : <button className="scene-action mark-stuck-btn" onClick={markStep}>这里有点难，标记一下</button>;

  return <>
    <header className="rehearsal-header">
      <div>
        <button className="scene-back" onClick={onBack}>← 场景列表</button>
        <h1 id="title" ref={title} tabIndex={-1}>{sceneTitle}</h1>
        <p>{outside ? status : phase === "review" || phase === "ended"
          ? "练习回顾" : <>对话对象 · {scene.role}</>}</p>
      </div>
      <div className="practice-settings">
        <span className="rehearsal-mode">本地规则演示</span>
        {difficultyPicker}
      </div>
    </header>
    <div className="practice-layout">
    {!temporary && <figure className="scene-stage">
      <img src={scenePicture(scene.id)} alt="" />
      <figcaption>{scene.view}</figcaption>
    </figure>}
    <section className="scene-practice" aria-label="场景互动">
      <p className="turn-status" role="status">{live && <>第 {state.step + 1} 个环节 · </>}{status}</p>
      {inStore && storeActions && <button type="button" onClick={useCashier}>
        {phase === "prepare" ? "开始结账" : state.step > 0 ? "查看付款提示"
          : state.variationPending ? "查看处理提示" : "填入参考回应"}
      </button>}
      {inStore && (phase === "prepare" || live) && <ol className="store-steps" aria-label="结账环节">
        {scene.turns.map((step, index) => <li key={step.line}
          aria-current={phase !== "prepare" && index === state.step ? "step" : undefined}>
          {step.title}
          {index < state.step && <span className="visually-hidden">已完成</span>}
        </li>)}
      </ol>}
      {phase === "prepare" && <>
        <h2>确认情境与角色</h2>
        <p>{scene.goal}</p>
        <p>你扮演自己，蛋蛋扮演{scene.role}。</p>
        <p className="scene-detail">{difficultyDetails[difficulty]} 可以按你的方式回应，随时求助、暂停或结束。</p>
        {temporary && <p className="scene-detail">临时情境使用通用回应。</p>}
        {!inStore && <button className="scene-action primary" onClick={() => dispatch({ type: "start" })}>开始预演</button>}
      </>}
      {messages.length > 0 && phase !== "ended" && <ol className="practice-log" role="log" aria-label="预演对话记录" tabIndex={0} ref={log}>
        {messages.map((message, index) => <li className={message.speaker === "user" ? "practice-user" : "practice-role"} key={index}>
          <strong className={message.speaker === "user" ? "visually-hidden" : undefined}>{message.speaker === "role" ? scene.role : "你"}</strong>
          {message.cue && <span className="practice-cue">{message.cue}</span>}
          <p>{message.text}</p>
        </li>)}
      </ol>}
      {phase === "role" && <form className="practice-composer" onSubmit={submit}>
        <label htmlFor="practice-reply">回应{scene.role}</label>
        <textarea ref={composer} id="practice-reply" value={draft} rows={2} maxLength={1000}
          placeholder="用你自己的话回应…" onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button className="scene-action primary" disabled={!draft.trim()}>发送回应</button>
        {difficulty === "friendly" && prompt && <div className="scene-choices" aria-label="填入参考短句">
          {prompt.choices.map(choice => <button type="button" key={choice} onClick={() => { setDraft(choice); composer.current?.focus(); }}>{choice}</button>)}
        </div>}
      </form>}
      {phase === "help" && prompt && <aside className="practice-help" aria-label="场外蛋蛋提供帮助">
        <h2 ref={focusHeading} tabIndex={-1}>场外蛋蛋</h2>
        <p className="help-hint">{prompt.hint}</p>
        <div className="scene-choices" aria-label="可以这样回应">
          {prompt.choices.map((choice) => <button className="scene-action" key={choice} onClick={() => {
            setDraft(choice);
            setNotice("已填入输入框，可以修改再发送。");
            dispatch({ type: "resume" });
          }}>「{choice}」</button>)}
        </div>
        {markControl}
      </aside>}
      {phase === "paused" && <aside className="practice-help" tabIndex={-1} ref={focusTarget}>
        <h2>场外蛋蛋 · 已暂停</h2>
        <p>{supportNote}</p>
        {markControl}
      </aside>}
      {notice && live && <p className="scene-detail" role="status">{notice}</p>}
      {live && <div className="scene-controls">
        {phase === "role"
          ? <button className="scene-action" onClick={() => dispatch({ type: "help" })}>求助 / 看其他说法</button>
          : <button className="scene-action primary" onClick={() => dispatch({ type: "resume" })}>继续预演</button>}
        {phase !== "paused" && <button className="scene-action" onClick={() => dispatch({ type: "pause" })}>暂停</button>}
        <button className="scene-action" onClick={restart}>重新预演</button>
        <button className="scene-action" onClick={() => dispatch({ type: "end" })}>结束预演</button>
      </div>}
      {live && <div className="step-controls">
        {phase === "role" && markControl}
        {hasStuckMark && <button className="scene-action" onClick={retryStuck}>从困难环节重练</button>}
      </div>}
      {phase === "review" && <aside className="practice-help" tabIndex={-1} ref={focusTarget}>
        <h2>预演已结束</h2>
        {state.finishReason === "safety" ? <p>我们先停下预演。如果你或别人可能马上受伤，请联系当地紧急服务，也可以请身边信任的人陪你。</p>
          : <p>好呀，我们先到这里。想再练的时候，蛋蛋在这里。</p>}
        <dl className="practice-review">
          <div><dt>这次练习</dt><dd>{scene.goal}</dd></div>
          <div><dt>实际经历</dt><dd>{state.replies} 次回应 · {state.helpUsed} 次求助</dd></div>
          {state.replies > 0 && <div><dt>可以带走的提示</dt><dd>{scene.turns[state.step].hint}</dd></div>}
          {hasStuckMark && <div><dt>标记的困难环节</dt><dd>第 {(state.stuckStep ?? 0) + 1} 个环节 · 可以从这里重新练</dd></div>}
        </dl>
        {state.finishReason !== "safety" && <label className="takeaway">想带到现场的一句话
          <textarea rows={2} maxLength={600} value={takeaway} disabled={saveStatus.busy || saveStatus.plan} onChange={e => setEditedTip(e.target.value)} /></label>}
        {showFeedback
          ? <form className="practice-form" onSubmit={(event) => { event.preventDefault(); dispatch({ type: "finish-review" }); }}>
            <label>有哪个环节还想再试一次？
              <textarea rows={2} value={feedback} maxLength={280} onChange={(event) => setFeedback(event.target.value)} />
            </label>
            <button className="scene-action">结束回顾</button>
          </form>
          : <button className="scene-action" onClick={() => setShowFeedback(true)}>写下这次的感受</button>}
        <div className="scene-controls">
          {state.finishReason !== "safety" && <>
            {hasStuckMark && <button className="scene-action primary" onClick={retryStuck}>从困难环节重练</button>}
            {saveStatus.plan ? <button className="scene-action" onClick={onSupport}>打开现实陪伴</button>
              : <button className="scene-action" disabled={saveStatus.busy || !takeaway.trim()} onClick={() => void save("plan")}>保存现实提示卡</button>}
            {saveStatus.card ? <button className="scene-action" onClick={onAlbum}>打开我的邮册</button>
              : <button className="scene-action" disabled={saveStatus.busy} onClick={() => void save("card")}>保存预演纪念卡</button>}
          </>}
          <button className="scene-action" onClick={() => { setFeedback(""); dispatch({ type: "finish-review" }); }}>跳过回顾</button>
          <button className="scene-action" onClick={restart}>再练一次</button>
          <button className="scene-action" onClick={onBack}>选择其他场景</button>
        </div>
        {saveStatus.message && <p role="status">{saveStatus.message}</p>}
      </aside>}
      {phase === "ended" && <>
        <h2>预演已结束</h2>
        {feedback && <p className="practice-reflection">{feedback}</p>}
        <div className="scene-controls">
          {hasStuckMark && state.finishReason !== "safety" && <button className="scene-action primary" onClick={retryStuck}>从困难环节重练</button>}
          <button className="scene-action" onClick={restart}>再练一次</button>
          <button className="scene-action" onClick={onBack}>选择其他场景</button>
          <button className="scene-action" onClick={onHome}>返回首页</button>
        </div>
      </>}
    </section>
    {!temporary && <aside className="panel practice-guidance" aria-label="独立练习提示">
      <h2>小贴士</h2><p>{phase === "help" ? "场外建议已打开，模拟角色在等你继续。" : "想看看参考说法时，可以打开场外求助。"} </p>
      {phase === "prepare" && <p>{scene.turns[0].hint}</p>}
    </aside>}
    </div>
  </>;
}
