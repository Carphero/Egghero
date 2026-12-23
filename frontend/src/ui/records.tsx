import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createSession, sendTurn } from "../api";
import { artwork, Dialog, Heading, MoodPicker, Notice, paperArt, quietReplies, savedTime, useDraft } from "./common";

type Kind = "diary" | "tree" | "reality";
type Intent = "" | "record" | "listen" | "advice";
export type Entry = {
  id: string; title: string; text: string; mood: string; intent: Intent;
  has_photo: boolean; created: string; updated: string;
};
type EntryInput = { title: string; text: string; mood?: string; intent?: Intent; photo?: string; remove_photo?: boolean };
type Card = { id: string; scene: string; created: string };

export async function readRecord<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) throw new Error("record_request_failed");
  return response.status === 204 ? undefined as T : response.json();
}

export function saveEntry(kind: Kind, data: EntryInput, id?: string) {
  return readRecord<Entry>("/api/records/" + kind + (id ? "/" + id : ""), {
    method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
}

const photoURL = (kind: Kind, entry: Entry) => `/api/records/${kind}/${entry.id}/photo?v=${encodeURIComponent(entry.updated)}`;

export function useRecordList<T>(path: string) {
  const [items, setItems] = useState<T[]>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    readRecord<T[]>(path, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setItems(value);
    }, () => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [path, attempt]);
  return { items, setItems, error, retry: () => { setError(false); retry((value) => value + 1); } };
}

function RecordStatus({ list, empty }: { list: { items?: readonly unknown[]; error: boolean; retry: () => void }; empty: string }) {
  if (list.error) return <div><Notice error>读取失败，请检查网络后重试。</Notice><button onClick={list.retry}>重新加载</button></div>;
  if (!list.items) return <Notice>正在读取记录…</Notice>;
  return list.items.length === 0 ? <p className="empty-state">{empty}</p> : null;
}

async function preparePhoto(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15_000_000) throw new Error("invalid_photo");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
    const surface = document.createElement("canvas");
    surface.width = Math.max(1, Math.round(bitmap.width * scale));
    surface.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = surface.getContext("2d");
    if (!context) throw new Error("photo_processing");
    context.fillStyle = "white";
    context.fillRect(0, 0, surface.width, surface.height);
    context.drawImage(bitmap, 0, 0, surface.width, surface.height);
    const encoded = surface.toDataURL("image/jpeg", .83);
    return encoded.slice(encoded.indexOf(",") + 1);
  } finally { bitmap.close(); }
}

export type PhotoChange = { photo?: string; remove_photo?: boolean };

function PhotoInput({ current, change, setChange, onBusy }: {
  current?: string; change: PhotoChange; setChange: (value: PhotoChange) => void; onBusy: (value: boolean) => void;
}) {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const url = change.photo ? "data:image/jpeg;base64," + change.photo : change.remove_photo ? undefined : current;
  return <div className="photo-input">
    {url && <img src={url} alt="待保存的用户照片" />}
    <label>上传照片（可选）<input type="file" accept="image/jpeg,image/png,image/webp" disabled={loading} onChange={async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      setLoading(true);
      onBusy(true);
      setError("");
      try { setChange({ photo: await preparePhoto(file) }); }
      catch { setError("照片无法读取，请选择 15 MB 以内的 JPG、PNG 或 WebP。"); }
      finally { setLoading(false); onBusy(false); }
    }} /></label>
    {loading && <Notice>正在处理照片…</Notice>}
    {error && <Notice error>{error}</Notice>}
    {url && <button type="button" onClick={() => setChange({ remove_photo: true })}>移除照片</button>}
  </div>;
}

function DeleteDialog({ name, close, remove }: { name: string; close: () => void; remove: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return <Dialog title="删除记录" close={close} busy={busy}><p>删除「{name}」？操作无法撤销。</p>
    {error && <Notice error>删除失败，可以重试。</Notice>}
    <div className="ui-actions">
      <button type="button" disabled={busy} onClick={close}>取消</button>
      <button type="button" className="danger-button" disabled={busy} onClick={async () => {
        setBusy(true);
        setError(false);
        try { await remove(); close(); }
        catch { setError(true); setBusy(false); }
      }}>{busy ? "删除中…" : "确认删除"}</button>
    </div>
  </Dialog>;
}

const happyMoods = [["✿", "开心"], ["❋", "平静"], ["✦", "兴奋"], ["◕", "有点低落"], ["☁", "有点焦虑"]] as const;
const treeMoods = [["☂", "难过"], ["✶", "烦躁"], ["☁", "焦虑"], ["☾", "疲惫"], ["◕", "有点崩溃"]] as const;
const intents = [["record", "只记录"], ["listen", "希望被倾听"], ["advice", "希望得到建议"]] as const;
const diaryDraft = { text: "", mood: "开心" };
const treeDraft = { text: "", mood: "难过", intent: "record" as Intent };
const practiceDraft = { title: "", text: "" };

function DiaryCalendar({ entries, open }: { entries: Entry[]; open: (entry: Entry) => void }) {
  const [month, setMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const year = month.getFullYear();
  const number = month.getMonth();
  const heading = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(month);
  const dates = new Map<number, Entry>();
  for (const entry of [...entries].reverse()) {
    const date = new Date(entry.created);
    if (date.getFullYear() === year && date.getMonth() === number) dates.set(date.getDate(), entry);
  }
  return <section className="panel diary-calendar">
    <div className="panel-heading"><h2>心情日历</h2>
      <div className="calendar-controls"><button className="round-button" aria-label="上个月" onClick={() => setMonth(new Date(year, number - 1, 1))}>‹</button>
        <span>{heading}</span><button className="round-button" aria-label="下个月" onClick={() => setMonth(new Date(year, number + 1, 1))}>›</button></div>
    </div>
    <div className="calendar-days">
      {["一", "二", "三", "四", "五", "六", "日"].map((label) => <strong key={label}>{label}</strong>)}
      {Array.from({ length: (month.getDay() + 6) % 7 }, (_, index) => <span key={"blank-" + index} />)}
      {Array.from({ length: new Date(year, number + 1, 0).getDate() }, (_, index) => {
        const day = index + 1;
        const entry = dates.get(day);
        return entry ? <button key={day} aria-label={`${number + 1}月${day}日的日记`} onClick={() => open(entry)}>
          {day}<span aria-hidden="true"> ✿</span>
        </button> : <span key={day}>{day}</span>;
      })}
    </div>
  </section>;
}

export function Diary() {
  const list = useRecordList<Entry>("/api/records/diary");
  const [draft, setDraft] = useDraft("diary", diaryDraft);
  const [photo, setPhoto] = useState<PhotoChange>({});
  const [photoDialog, setPhotoDialog] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Entry>();
  const [edit, setEdit] = useState<Entry>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const recent = list.items ?? [];

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.text.trim() || busy || photoBusy) return;
    setBusy(true);
    setNotice("");
    setFailed(false);
    try {
      const saved = await saveEntry("diary", { title: "开心日记", ...draft, ...photo });
      list.setItems((items) => [saved, ...(items ?? [])]);
      setDraft(diaryDraft);
      setPhoto({});
      setWriting(false);
      setNotice("日记已保存，向日葵园里多了一朵。");
    } catch { setFailed(true); setNotice("保存失败，草稿已保留。"); }
    finally { setBusy(false); }
  }

  return <div className="diary-page">
    <Heading title="开心日记" description="记录今天的心情，种下一朵向日葵" />
    <div className="diary-layout">
      <form className={`panel stack-form diary-editor ${writing ? "diary-editing" : ""}`} onSubmit={create}>
        <label>今天过得怎么样？<textarea ref={editor} value={draft.text} rows={5} maxLength={2000}
          placeholder="写下今天让你开心、难过、紧张或有趣的事…" onChange={(event) => setDraft({ ...draft, text: event.target.value })} /></label>
        {!draft.text && <div className="writing-prompts" aria-label="选择一个日记开头">
          {["今天我为自己做了一件事：", "我想记住这个瞬间："].map(text =>
            <button type="button" key={text} onClick={() => { setDraft({ ...draft, text }); editor.current?.focus(); }}>{text}</button>)}
        </div>}
        <div className="ui-actions">
          <button type="button" onClick={() => setPhotoDialog(true)}>{photo.photo ? "查看或替换照片" : "添加照片"}</button>
          <button className="gold-button" disabled={!draft.text.trim() || busy || photoBusy}>{busy ? "保存中…" : "保存日记"}</button>
        </div>
        {notice && failed && <Notice error>{notice}</Notice>}
      </form>
      <section className="panel diary-mood"><h2>今天的心情是？</h2>
        <MoodPicker moods={happyMoods} value={draft.mood} onChange={(mood) => setDraft({ ...draft, mood })} />
      </section>
      <section className="panel diary-garden">
        <div className="panel-heading"><h2>我的向日葵园</h2><span>{recent.length} 朵</span></div>
        {recent.length === 0 ? <p>保存第一篇日记，就会在这里种下一朵向日葵。</p> : <ul className="flower-grid">
          {recent.map((entry, index) => <li key={entry.id}><button aria-label={`打开第 ${recent.length - index} 朵向日葵对应的日记`} onClick={() => setSelected(entry)}>
            <img src={artwork("sunflower")} alt="" /></button></li>)}
        </ul>}
      </section>
      <section className="panel diary-records"><h2>我的日记</h2>
        {notice && !failed && <Notice>{notice}</Notice>}
        <RecordStatus list={list} empty="想记下什么时，可以先写一篇。" />
        <ul className="record-list">{recent.map((entry) => <li key={entry.id}><button onClick={() => setSelected(entry)}>
          {entry.has_photo && <img src={photoURL("diary", entry)} alt="用户上传的照片" />}
          <span><small>{savedTime(entry.created)} · {entry.mood}</small><strong>{entry.text}</strong></span>
        </button></li>)}</ul>
      </section>
      <DiaryCalendar entries={recent} open={setSelected} />
      <button className="gold-button diary-write" onClick={() => {
        setWriting(true);
        requestAnimationFrame(() => editor.current?.focus());
      }}>写一篇开心日记</button>
    </div>
    {photoDialog && <Dialog title="添加日记照片" busy={photoBusy} close={() => setPhotoDialog(false)}>
      <PhotoInput change={photo} setChange={setPhoto} onBusy={setPhotoBusy} />
      <button type="button" className="primary" disabled={photoBusy} onClick={() => setPhotoDialog(false)}>完成</button>
    </Dialog>}
    {selected && <EntryDetail kind="diary" entry={selected} close={() => setSelected(undefined)} edit={() => {
      setEdit(selected); setSelected(undefined);
    }} />}
    {edit && <EntryEditor kind="diary" entry={edit} close={() => setEdit(undefined)} saved={(entry) => {
      list.setItems((items) => items?.map((old) => old.id === entry.id ? entry : old));
      setEdit(undefined);
      setSelected(entry);
    }} />}
  </div>;
}

export function MoodTree() {
  const list = useRecordList<Entry>("/api/records/tree");
  const [draft, setDraft] = useDraft("tree", treeDraft);
  const [selected, setSelected] = useState<Entry>();
  const [edit, setEdit] = useState<Entry>();
  const [remove, setRemove] = useState<Entry>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState(false);
  const [listenText, setListenText] = useState("");
  const [listener, setListener] = useState({ busy: false, reply: "", error: false });
  const listening = useRef<AbortController>(null);

  useEffect(() => () => listening.current?.abort(), []);

  async function listen(text: string) {
    if (listening.current) return;
    const controller = new AbortController();
    listening.current = controller;
    setListener({ busy: true, reply: "", error: false });
    try {
      const session = await createSession(controller.signal);
      let reply = "";
      const quiet = quietReplies();
      for await (const event of sendTurn(session, text, controller.signal)) {
        if (event.type === "error") throw new Error(event.code);
        if (event.type === "message_delta") {
          reply += event.text;
          if (!quiet) setListener({ busy: true, reply, error: false });
        }
      }
      if (!reply) throw new Error("empty_reply");
      setListener({ busy: false, reply, error: false });
    } catch {
      setListener({ busy: false, reply: "", error: !controller.signal.aborted });
    } finally { listening.current = null; }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.text.trim() || busy) return;
    setBusy(true);
    setFeedback("");
    setFailed(false);
    setListenText("");
    setListener({ busy: false, reply: "", error: false });
    try {
      const saved = await saveEntry("tree", { title: "心情记录", ...draft });
      list.setItems((items) => [saved, ...(items ?? [])]);
      setDraft(treeDraft);
      if (draft.intent === "listen") setListenText(saved.text);
      setFeedback(draft.intent === "record" ? "记录已保存。" : draft.intent === "listen"
        ? "记录已保存。你可以慢慢说，也可以先停在这里。"
        : "记录已保存。试着想一件此刻能让自己舒服一点的小事。可以只是喝口水、换个安静的位置，或找一位信任的人聊聊。");
    } catch { setFailed(true); setFeedback("保存失败，草稿已保留。"); }
    finally { setBusy(false); }
  }

  return <div className="tree-page">
    <Heading title="心情树洞" description="有些心情，可以慢慢说" />
    <div className="tree-layout">
      <section className="panel tree-mood"><h2>现在的心情是？</h2>
        <MoodPicker moods={treeMoods} value={draft.mood} onChange={(mood) => setDraft({ ...draft, mood })} />
      </section>
      <form className="panel stack-form tree-write" onSubmit={create}>
        <label>写下你的心情吧<textarea rows={5} maxLength={2000} value={draft.text}
          onChange={(event) => setDraft({ ...draft, text: event.target.value })} /></label>
        <fieldset><legend>此刻想要的支持</legend><div className="ui-actions">
          {intents.map(([value, label]) => <button key={value} type="button" aria-pressed={draft.intent === value} onClick={() => setDraft({ ...draft, intent: value })}>{label}</button>)}
        </div></fieldset>
        <p className="small-text">草稿留在这个标签页。保存后，共用这个浏览器的人也可能看到记录。</p>
        <button className="primary" disabled={!draft.text.trim() || busy || listener.busy}>{busy ? "保存中…" : draft.intent === "record" ? "保存记录" : "保存这次倾诉"}</button>
        {feedback && <Notice error={failed}>{feedback}</Notice>}
        {listenText && <div className="practice-help">
          <p className="small-text">点下按钮，蛋蛋会用本地模拟对话回应这段文字。</p>
          {listener.reply && <p><strong>蛋蛋 · Mock</strong><br />{listener.reply}</p>}
          {listener.error && <Notice error>回复失败，可以重新发送。</Notice>}
          {listener.busy ? <div className="ui-actions"><span role="status">正在回复…</span>
            <button type="button" onClick={() => listening.current?.abort()}>停止生成</button></div>
            : <button type="button" onClick={() => void listen(listenText)}>{listener.error ? "重新发送" : "听听蛋蛋的回应"}</button>}
        </div>}
      </form>
      <section className="panel tree-history"><h2>我的心情记录</h2>
        <RecordStatus list={list} empty="保存的记录会出现在这里。" />
        <ul className="record-list">{list.items?.map((entry) => <li key={entry.id}><button onClick={() => setSelected(entry)}>
          <span><small>{savedTime(entry.created)} · {entry.mood}</small><strong>{entry.text}</strong></span>
        </button></li>)}</ul>
      </section>
    </div>
    {selected && <EntryDetail kind="tree" entry={selected} close={() => setSelected(undefined)}
      edit={() => { setEdit(selected); setSelected(undefined); }} remove={() => { setRemove(selected); setSelected(undefined); }} />}
    {edit && <EntryEditor kind="tree" entry={edit} close={() => setEdit(undefined)} saved={(entry) => {
      list.setItems((items) => items?.map((old) => old.id === entry.id ? entry : old));
      setEdit(undefined);
      setSelected(entry);
    }} />}
    {remove && <DeleteDialog name={remove.title} close={() => setRemove(undefined)} remove={async () => {
      await readRecord("/api/records/tree/" + remove.id, { method: "DELETE" });
      list.setItems((items) => items?.filter((item) => item.id !== remove.id));
    }} />}
  </div>;
}

function EntryDetail({ kind, entry, close, edit, remove }: {
  kind: Kind; entry: Entry; close: () => void; edit: () => void; remove?: () => void;
}) {
  return <Dialog title={entry.title} close={close}>
    {entry.has_photo && <figure className="detail-photo"><img src={photoURL(kind, entry)} alt="用户上传的照片" /><figcaption>用户照片</figcaption></figure>}
    <p className="small-text">保存于 {savedTime(entry.created)}{entry.mood && " · " + entry.mood}</p>
    {entry.intent && <p>{intents.find(([value]) => value === entry.intent)?.[1]}</p>}
    <p className="record-text">{entry.text}</p>
    <div className="ui-actions"><button onClick={edit}>编辑</button>{remove && <button onClick={remove}>删除</button>}</div>
  </Dialog>;
}

function EntryEditor({ kind, entry, close, saved }: {
  kind: Kind; entry?: Entry; close: () => void; saved: (value: Entry) => void;
}) {
  const [newPractice, setNewPractice] = useDraft("practice-entry", practiceDraft);
  const [title, setTitle] = useState(entry?.title ?? newPractice.title);
  const [text, setText] = useState(entry?.text ?? newPractice.text);
  const [mood, setMood] = useState(entry?.mood ?? "");
  const [intent, setIntent] = useState<Intent>(entry?.intent ?? "");
  const [photo, setPhoto] = useState<PhotoChange>({});
  const [photoBusy, setPhotoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const intentId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || (kind !== "reality" && !text.trim()) || saving || photoBusy) return;
    setSaving(true);
    setError(false);
    try {
      const result = await saveEntry(kind, { title, text, mood, intent, ...photo }, entry?.id);
      if (!entry) setNewPractice(practiceDraft);
      saved(result);
    } catch { setError(true); setSaving(false); }
  }

  return <Dialog title={entry ? "编辑记录" : "添加实践记录"} close={close} busy={saving || photoBusy}>
    <form onSubmit={submit}>
      {kind === "reality" && <label>标题<input value={title} maxLength={60} required onChange={(event) => {
        const value = event.target.value;
        setTitle(value);
        if (!entry) setNewPractice({ title: value, text });
      }} /></label>}
      <label>{kind === "reality" ? "实践笔记（可选）" : "正文"}<textarea value={text} rows={4} maxLength={2000} onChange={(event) => {
        const value = event.target.value;
        setText(value);
        if (!entry) setNewPractice({ title, text: value });
      }} /></label>
      {kind !== "reality" && <MoodPicker moods={kind === "diary" ? happyMoods : treeMoods} value={mood} onChange={setMood} />}
      {kind === "tree" && <label htmlFor={intentId}>此刻想要的支持<select id={intentId} value={intent} onChange={(event) => {
        const next = intents.find(([value]) => value === event.target.value);
        if (next) setIntent(next[0]);
      }}>{intents.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>}
      {kind !== "tree" && <PhotoInput current={entry?.has_photo ? photoURL(kind, entry) : undefined} change={photo} setChange={setPhoto} onBusy={setPhotoBusy} />}
      {error && <Notice error>保存失败，可以重试。</Notice>}
      <button className="primary" disabled={!title.trim() || (kind !== "reality" && !text.trim()) || saving || photoBusy}>{saving ? "保存中…" : "保存记录"}</button>
    </form>
  </Dialog>;
}

const cardImage = (card: Card) => "/api/practice/cards/" + card.id + "/image";

function RenameCard({ card, close, saved }: { card: Card; close: () => void; saved: (value: Card) => void }) {
  const [title, setTitle] = useState(card.scene);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return <Dialog title="编辑纪念卡标题" close={close} busy={busy}><form onSubmit={async (event) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(false);
    try {
      saved(await readRecord<Card>("/api/practice/cards/" + card.id, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scene: title }),
      }));
    } catch { setError(true); setBusy(false); }
  }}>
    <label>标题<input value={title} maxLength={60} onChange={(event) => setTitle(event.target.value)} /></label>
    {error && <Notice error>保存失败，可以重试。</Notice>}
    <button className="primary" disabled={busy || !title.trim()}>{busy ? "保存中…" : "保存修改"}</button>
  </form></Dialog>;
}

export function PracticeAlbum({ initialTab = "cards" }: { initialTab?: "cards" | "reality" }) {
  const cards = useRecordList<Card>("/api/practice/cards");
  const practice = useRecordList<Entry>("/api/records/reality");
  const [tab, setTab] = useState(initialTab);
  const [selectedCard, showCard] = useState<Card>();
  const [selectedPractice, showPractice] = useState<Entry>();
  const [editPractice, setEditPractice] = useState<Entry | "new">();
  const [editCard, setEditCard] = useState<Card>();
  const [remove, setRemove] = useState<{ name: string; url: string; done: () => void }>();
  return <div className="album-page">
    <Heading title="我的邮册" description="收藏自己的经历" />
    <section className="panel">
      <div className="panel-heading"><div className="ui-actions" role="group" aria-label="邮册分类">
        <button aria-pressed={tab === "cards"} onClick={() => setTab("cards")}>预演纪念</button>
        <button aria-pressed={tab === "reality"} onClick={() => setTab("reality")}>现实经历</button>
      </div>{tab === "reality" && <button className="primary" onClick={() => setEditPractice("new")}>添加实践记录</button>}</div>
      {tab === "cards" ? <><RecordStatus list={cards} empty="预演结束后，可以选择保存一张纪念卡。" />
        <ul className="polaroids">{cards.items?.map((card) => <li key={card.id}>
          <button onClick={() => showCard(card)} aria-label={card.scene + "详情"}><img src={cardImage(card)} alt={card.scene + "预演纪念卡"} />
            <span><strong>{card.scene}</strong><small>生成插画纪念卡 · {savedTime(card.created)}</small></span></button>
        </li>)}</ul></> : <><RecordStatus list={practice} empty="想收藏一次现实经历时，可以添加实践记录。" />
        <ul className="polaroids">{practice.items?.map((entry) => <li key={entry.id}>
          <button onClick={() => showPractice(entry)}>{entry.has_photo ? <img src={photoURL("reality", entry)} alt="用户上传的照片" /> : <span className="polaroid-blank" aria-hidden="true"><img src={paperArt("egg")} alt="" /></span>}
            <span><strong>{entry.title}</strong><small>{entry.has_photo ? "用户照片" : "文字记录"} · {savedTime(entry.created)}</small></span></button>
        </li>)}</ul></>}
    </section>
    {selectedCard && <Dialog title={selectedCard.scene} close={() => showCard(undefined)}>
      <figure className="detail-photo"><img src={cardImage(selectedCard)} alt={selectedCard.scene + "预演纪念卡"} /><figcaption>生成插画纪念卡</figcaption></figure>
      <p>保存于 {savedTime(selectedCard.created)}</p>
      <div className="ui-actions">
        <a href={cardImage(selectedCard)} download={selectedCard.scene + ".png"}>下载 PNG</a>
        <button onClick={() => { setEditCard(selectedCard); showCard(undefined); }}>编辑</button>
        <button onClick={() => {
          setRemove({ name: selectedCard.scene, url: "/api/practice/cards/" + selectedCard.id,
            done: () => cards.setItems((items) => items?.filter((item) => item.id !== selectedCard.id)) });
          showCard(undefined);
        }}>删除</button>
      </div>
    </Dialog>}
    {selectedPractice && <EntryDetail kind="reality" entry={selectedPractice} close={() => showPractice(undefined)}
      edit={() => { setEditPractice(selectedPractice); showPractice(undefined); }} remove={() => {
        setRemove({ name: selectedPractice.title, url: "/api/records/reality/" + selectedPractice.id,
          done: () => practice.setItems((items) => items?.filter((item) => item.id !== selectedPractice.id)) });
        showPractice(undefined);
      }} />}
    {editCard && <RenameCard card={editCard} close={() => setEditCard(undefined)} saved={(card) => {
      cards.setItems((items) => items?.map((old) => old.id === card.id ? card : old));
      setEditCard(undefined);
      showCard(card);
    }} />}
    {editPractice && <EntryEditor kind="reality" entry={editPractice === "new" ? undefined : editPractice}
      close={() => setEditPractice(undefined)} saved={(entry) => {
        practice.setItems((items) => editPractice === "new" ? [entry, ...(items ?? [])]
          : items?.map((old) => old.id === entry.id ? entry : old));
        setEditPractice(undefined);
        showPractice(entry);
      }} />}
    {remove && <DeleteDialog name={remove.name} close={() => setRemove(undefined)} remove={async () => {
      await readRecord(remove.url, { method: "DELETE" });
      remove.done();
    }} />}
  </div>;
}
