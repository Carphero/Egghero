import { useEffect, useRef, useState } from "react";
import { BUS_STOPS } from "../scenes-catalog";
import type { Session } from "../rehearsal-planet";

export function TravelFilm({ office, riding, still, paused }: {
  office: boolean; riding: boolean; still: boolean; paused: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const name = office ? "office" : riding ? "bus-ride" : "bus-stop";
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const film = ref.current!;
    if (paused || still) film.pause();
    else if (!film.ended) void film.play().catch(() => {});
    return () => film.pause();
  }, [name, paused, still]);
  return <div className="tea-film travel-film">
    <video key={name} ref={ref} className="current" muted playsInline preload="auto"
      aria-label={office ? "走到社区办事窗口" : riding ? "17 路公交正在行驶" : "17 路停在站台"}
      src={import.meta.env.BASE_URL + "art/rehearsal-2d/" + name + ".mp4"}
      onLoadedMetadata={e => { if (still) e.currentTarget.currentTime = 2; }}
      onError={() => setFailed(true)} onLoadedData={() => setFailed(false)} />
    {failed && <img src={import.meta.env.BASE_URL + "art/papercraft/cutouts/" + (office ? "counter-bg.webp" : "bus-stop.png")} alt="" />}
  </div>;
}

type SheetProps = {
  session: Session;
  suggest: (line: string) => void;
  showCard: (line: string) => void;
  disabled: boolean;
};

export function BusTicket({ session, suggest, showCard, disabled }: SheetProps) {
  const scanned = session.landmarks?.includes("已刷 2 元乘车码");
  return <div className="practice-sheet">
    <header className="route-heading"><strong>17</strong><div>人民广场东门<small>往火车站方向 · 票价 2 元</small></div></header>
    <ol className="route-stops" aria-label="17 路模拟站点">
      {BUS_STOPS.map(stop => <li key={stop.idx} className={"target" in stop ? "destination" : ""}>
        <i aria-hidden="true" />{stop.name}{"target" in stop && <small>第 4 站 · 后门下</small>}
      </li>)}
    </ol>
    <div className="sheet-actions">
      <button disabled={disabled} onClick={() => showCard("师傅您好，请问这趟车到人民广场东门吗？")}>出示目的地</button>
      <button disabled={disabled} className="tea-primary" onClick={() => suggest(scanned
        ? "师傅，听到报站后，我从后门下车对吗？" : "我刷好乘车码了，听到滴的一声。")}>
        {scanned ? "练习问下车" : "模拟刷码并练习说"}
      </button>
    </div>
  </div>;
}

const steps = [
  ["领取申请单", "先向工作人员要一张申请单。", "您好，请问在哪里领申请单？"],
  ["填写必填项", "不确定的地方可以先问清楚。", "第二步我没听清，能请您再说一遍吗？"],
  ["交回窗口", "填完后交给窗口的工作人员。", "我填好了，是交给您吗？"],
];
export function OfficeSlip({ session, suggest, showCard, disabled, done, toggle }: SheetProps & {
  done: number[]; toggle: (step: number) => void;
}) {
  return <div className="practice-sheet">
    <header className="office-heading"><strong>申请单办理</strong><span>我的备忘</span></header>
    <ol className="office-steps">
      {steps.map(([name, info, line], i) => <li key={name} aria-current={session.counter_step === i+1 ? "step" : undefined}>
        <label><input type="checkbox" checked={done.includes(i)} onChange={() => toggle(i)} />
          <span>{name}<small>{info}</small></span></label>
          <button disabled={disabled} onClick={() => suggest(line)} aria-label={"练习询问" + name}>问这步</button>
      </li>)}
    </ol>
    <div className="sheet-actions">
      <button disabled={disabled} onClick={() => showCard(steps.map(([title]) => title).join(" → "))}>放大步骤</button>
      <button disabled={disabled} className="tea-primary" onClick={() => suggest("可以帮我把办理步骤写下来吗？")}>练习请对方写下</button>
    </div>
  </div>;
}

export function promptFor(s: Session): [string, string] {
  const last = s.messages.at(-1)?.text ?? "";
  const notes = s.landmarks || [];
  if (s.scene === "bus-route") {
    if (/人民公园.*[?？]/.test(last)) return ["纠正听错的站名", "不是人民公园，我想去人民广场东门。"];
    if (!notes.some(n => n.includes("17 路"))) return ["说出你想去的地方", "师傅您好，这车到人民广场东门吗？"];
    if (!notes.some(n => n.includes("四站"))) return ["确认要坐几站", "请问从这里过去要坐几站？"];
    if (!notes.some(n => n.includes("后门"))) return ["确认下车位置", "我应该从哪个门下车？"];
    return ["试着复述一次", "坐四站，听到人民广场东门就从后门下，对吗？"];
  }
  if (s.scene === "service-counter") {
    if (s.counter_question) return ["说说想看哪一步", "能只写给我第二步吗？"];
    if (s.counter_step === 1) return ["问问接下来怎么做", "我拿到了申请单，下一步做什么？"];
    if (s.counter_step === 2) return ["确认填写要求", "第二步只填必填项就可以吗？"];
    if (s.counter_step === 3) return ["向对方确认", "我填好了，是交给您吗？"];
    return ["先说你需要什么帮助", "我第一次来，可以一次只说一步吗？"];
  }
  if (s.paid) return ["问问取餐的事", "请问在哪里取餐？"];
  if (s.items.length) return ["确认或修改口味", "请帮我把刚才那杯改成半糖少冰。"];
  return ["可以先问问口味", "我喜欢茶香重一点的，有什么推荐吗？"];
}
