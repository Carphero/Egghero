export type SceneId = "tea-shop" | "park-restroom" | "bus-route" | "service-counter";

export type DifficultyId =
  | "direct"
  | "clarifying"
  | "friendly"
  | "brief"
  | "distracted"
  | "rushed"
  | "friction";

export type LaunchPayload = {
  scene: SceneId;
  difficulty: DifficultyId;
  dynamic: boolean;
  autoEnter: boolean;
};

export type DifficultyOption = {
  id: DifficultyId;
  label: string;
  desc: string;
  friction?: boolean;
};

export type ScenePropItem = {
  file: string;
  label: string;
  action: "say" | "cue" | "tea-menu" | "tea-pay" | "tea-collect" | "bus-scan";
  text?: string;
  highlight?: boolean;
};

export type SceneMeta = {
  id: SceneId;
  title: string;
  shortPin: string;
  role: string;
  roleFor?: (difficulty: DifficultyId) => string;
  thumb: string;
  bg: string;
  goal: string;
  outsideTitle: string;
  cta: string;
  difficulties: DifficultyOption[];
  defaultDifficulty: DifficultyId;
  characterFor: (difficulty: DifficultyId, emotion?: "smile" | "listen" | "serve") => string;
  helpLine: string;
  defaultCue: string;
  quickChips: (ctx: {
    difficulty: DifficultyId;
    phase: string;
    hasItems: boolean;
  }) => string[];
  props: (ctx: {
    phase: string;
    hasItems: boolean;
    paid: boolean;
    cardScanned: boolean;
  }) => ScenePropItem[];
};

export const cutoutUrl = (file: string) =>
  `${import.meta.env.BASE_URL}art/papercraft/cutouts/${file}`;

export const spaceArtUrl = (file: string) =>
  `${import.meta.env.BASE_URL}art/space/${file}`;

export const BUS_STOPS = [
  { idx: 1, name: "始发站" },
  { idx: 2, name: "人民公园" },
  { idx: 3, name: "百货大楼" },
  { idx: 4, name: "人民广场东门", target: true },
  { idx: 5, name: "火车站" },
] as const;

export const SCENES: Record<SceneId, SceneMeta> = {
  "tea-shop": {
    id: "tea-shop",
    title: "纸艺奶茶店",
    shortPin: "奶茶店 · 点单",
    role: "奶茶店店员",
    thumb: "tea-kiosk.webp",
    bg: "tea-counter-bg.webp",
    goal: "按自己的节奏看菜单、点单、修改糖度冰量、核对订单并取餐。",
    outsideTitle: "到奶茶店门口啦",
    cta: "走进奶茶店",
    difficulties: [
      { id: "direct", label: "直接配合", desc: "温和耐心、顺着你的节奏聊" },
      { id: "clarifying", label: "温和追问一步", desc: "确认糖度冰量或哪一杯" },
    ],
    defaultDifficulty: "direct",
    characterFor: (_diff, emotion) => (emotion === "serve" ? "clerk-serve.webp" : "clerk-smile.webp"),
    helpLine: "慢慢来，不着急。可以先看菜单，也可以问店员有什么推荐。",
    defaultCue: "你好，我想点一杯珍珠奶茶，半糖少冰，麻烦说慢一点，谢谢。",
    quickChips: ({ phase, hasItems }) => {
      if (phase === "pickup") return ["谢谢，我来领取饮品。", "请问这杯是我的吗？"];
      if (hasItems) return ["就这些，请帮我核对订单。", "改成半糖少冰可以吗？", "我想换成柠檬果茶。"];
      return ["可以看看菜单吗？", "我要一杯珍珠奶茶，半糖少冰", "有什么不那么甜的推荐吗？"];
    },
    props: ({ phase, hasItems }) => [
      { file: "tea-pearl.webp", label: "珍珠奶茶", action: "say", text: "我要一杯珍珠奶茶，半糖少冰" },
      { file: "tea-jasmine.webp", label: "茉莉奶绿", action: "say", text: "我要一杯茉莉奶绿，三分糖去冰" },
      { file: "tea-lemon.webp", label: "柠檬果茶", action: "say", text: "我要一杯柠檬果茶，少冰" },
      {
        file: "tea-ticket.webp",
        label: phase === "pickup" ? "出示取餐码领取" : hasItems ? "核对订单" : "查看大字菜单",
        highlight: phase === "pickup" || hasItems,
        action: phase === "pickup" ? "tea-collect" : hasItems ? "tea-pay" : "tea-menu",
      },
    ],
  },

  "park-restroom": {
    id: "park-restroom",
    title: "公园 · 问洗手间",
    shortPin: "公园 · 问洗手间",
    role: "公园保洁阿姨",
    roleFor: (diff) => (diff === "rushed" ? "公园保安师傅" : "公园保洁阿姨"),
    thumb: "park-gate.webp",
    bg: "park-ginkgo-bg.jpg",
    goal: "在公园银杏步道向保洁阿姨或保安问清红房子公厕的方向、地标（黄滑梯）与位置。",
    outsideTitle: "到银杏步道入口啦",
    cta: "走进银杏步道",
    difficulties: [
      { id: "friendly", label: "一、友好耐心", desc: "保洁阿姨停下扫帚慢说" },
      { id: "brief", label: "二、简短忙碌", desc: "推垃圾车，问一句答一句" },
      { id: "distracted", label: "三、分心听不清", desc: "戴耳机把洗手间听成洗手池" },
      { id: "rushed", label: "四、快节奏先反问", desc: "保安指挥停车，语速快" },
      { id: "friction", label: "五、进阶·误解摩擦", desc: "被误会跟在后头（随时可暂停）", friction: true },
    ],
    defaultDifficulty: "friendly",
    characterFor: (diff) => (diff === "rushed" ? "park-guard.webp" : "park-auntie.webp"),
    helpLine: "可以先把「洗手间 / 红房子公厕」说出来，也可以直接点下方「出示手机便签」放大给对方看。",
    defaultCue: "您好，请问「红房子公厕」怎么走？麻烦慢一点说，谢谢。",
    quickChips: ({ difficulty }) => {
      if (difficulty === "friction") {
        return ["对不起，我看您在忙没敢打断，我想找洗手间。", "我手机地图上有，就是红房子公厕。"];
      }
      if (difficulty === "distracted") {
        return ["不是洗手池，是洗手间、厕所。", "请问中间要拐弯吗？"];
      }
      if (difficulty === "rushed") {
        return ["师傅，请问洗手间在哪边？", "过了黄滑梯一直走，在路左边吗？", "谢谢师傅，我贴着边走。"];
      }
      return ["阿姨您好，请问洗手间在哪边？", "一直往前走，过了黄滑梯就是红房子吗？", "红房子在路的左边还是右边？"];
    },
    props: () => [
      { file: "park-prop-01.png", label: "出示手机便签", action: "cue", text: "您好，请问「红房子公厕」怎么走？" },
      { file: "park-prop-02.png", label: "确认带纸巾", action: "say", text: "我自己带纸巾了，请问里面有纸吗？" },
      { file: "park-prop-03.png", label: "确认直走方向", action: "say", text: "请问中间要拐弯吗，还是照直走？" },
      { file: "park-prop-04.png", label: "确认红房子位置", action: "say", text: "红房子是在路的左边还是右边呀？" },
    ],
  },

  "bus-route": {
    id: "bus-route",
    title: "公交站 · 问路",
    shortPin: "公交站 · 问路",
    role: "17 路公交司机师傅",
    thumb: "bus-stop.webp",
    bg: "bus-interior-bg.jpg",
    goal: "上 17 路公交车刷 2 元乘车码，向司机确认「人民广场东门」坐四站、过三个红绿灯、后门下车。",
    outsideTitle: "17 路公交进站了",
    cta: "登上 17 路公交",
    difficulties: [
      { id: "friendly", label: "一、友好耐心", desc: "进站停稳回头耐心讲" },
      { id: "brief", label: "二、简短忙碌", desc: "盯前方路况，简短回答" },
      { id: "distracted", label: "三、分心听不清", desc: "听岔成「人民公园」需纠正" },
      { id: "rushed", label: "四、快节奏先反问", desc: "早高峰晚点，语速快" },
      { id: "friction", label: "五、进阶·误解摩擦", desc: "没听见刷卡声（随时可暂停）", friction: true },
    ],
    defaultDifficulty: "friendly",
    characterFor: () => "bus-driver.webp",
    helpLine: "可以先点「刷乘车码」，再问司机这车到不到人民广场东门、坐几站、从哪个门下。",
    defaultCue: "17 路 · 过 3 个红绿灯 · 坐 4 站 · 人民广场东门（后门下）",
    quickChips: ({ difficulty }) => {
      if (difficulty === "friction") {
        return ["我刷了乘车码，刚才滴了一声，我再刷一次。", "不好意思我这就往里走，请问人民广场东门坐几站？"];
      }
      if (difficulty === "distracted") {
        return ["不是人民公园，是人民广场东门。", "请问要过三个红绿灯、坐四站吗？"];
      }
      return ["师傅您好，这车到人民广场东门吗？", "请问坐几站，是从后门下吗？", "下一站是东门吗？"];
    },
    props: ({ cardScanned }) => [
      {
        file: "bus-prop-01.png",
        label: cardScanned ? "已刷码 2 元 ✓" : "刷乘车码（滴）",
        highlight: !cardScanned,
        action: "bus-scan",
      },
      { file: "bus-prop-02.png", label: "出示备忘录", action: "cue", text: "17 路 · 过 3 个红绿灯 · 坐 4 站 · 人民广场东门（后门下）" },
      { file: "bus-prop-03.png", label: "按铃准备下车", action: "say", text: "谢谢师傅，下一站人民广场东门我从后门下。" },
      { file: "bus-prop-04.png", label: "确认第四个红点", action: "say", text: "请问是线路图第四个红点、人民广场东门对吧？" },
    ],
  },

  "service-counter": {
    id: "service-counter",
    title: "社区办事窗口",
    shortPin: "社区办事窗口",
    role: "社区窗口工作人员",
    thumb: "library-cottage.webp",
    bg: "counter-bg.webp",
    goal: "练习请工作人员放慢语速、确认办理流程，或把关键步骤写下来带走。",
    outsideTitle: "到社区办事窗口了",
    cta: "走到办事窗口",
    difficulties: [
      { id: "direct", label: "直接配合", desc: "直接清楚说明或写下步骤" },
      { id: "clarifying", label: "温和追问一步", desc: "先问你想看全部还是某一步" },
    ],
    defaultDifficulty: "direct",
    characterFor: () => "counter-staff.webp",
    helpLine: "你可以请对方慢一点，一次说一个步骤，或者直接把步骤写下来。",
    defaultCue: "你好，麻烦说慢一点，或者帮我把办理步骤写下来，谢谢。",
    quickChips: () => ["可以帮我写下来吗？", "可以慢一点，一次说一个步骤吗？", "请问第一步要先做什么？"],
    props: () => [
      { file: "tea-ticket.webp", label: "请对方写下步骤", action: "say", text: "可以帮我把办理步骤写下来吗？" },
      { file: "park-prop-01.png", label: "放大提示卡", action: "cue", text: "你好，麻烦说慢一点，或者帮我把步骤写下来，谢谢。" },
    ],
  },
};

export const SCENE_ORDER: readonly SceneId[] = [
  "tea-shop",
  "park-restroom",
  "bus-route",
  "service-counter",
];

export type ExpansionSceneId =
  | "convenience-store"
  | "clinic-desk"
  | "barber-shop"
  | "library-desk"
  | "metro-station"
  | "bakery-cafe";

export type ExpansionSceneMeta = {
  id: ExpansionSceneId;
  spread: 1 | 2;
  title: string;
  role: string;
  goal: string;
  chatPrompt: string;
  accent: string;
  roofColor: string;
  icon: string;
  /** Once GPT papercraft cutout is dropped into public/art/papercraft/cutouts/, set filename here */
  cutoutFile?: string;
};

export const EXPANSION_SCENES: Record<ExpansionSceneId, ExpansionSceneMeta> = {
  "convenience-store": {
    id: "convenience-store",
    spread: 1,
    title: "社区便利店",
    role: "便利店收银员",
    goal: "练习询问货架位置、结账时从容回应“要不要袋子/会员”，不被推销打乱节奏。",
    chatPrompt: "我想先和蛋蛋聊聊在便利店找不到东西或结账被问要不要办会员时该怎么说。",
    accent: "#7c996f",
    roofColor: "#89a87a",
    icon: "🥛",
    cutoutFile: "scene-convenience-store.webp",
  },
  "clinic-desk": {
    id: "clinic-desk",
    spread: 1,
    title: "社区诊所 · 挂号取药",
    role: "药房与导诊护士",
    goal: "练习说清哪里不舒服、核对服药频次，并请对方把关键医嘱写下来带走。",
    chatPrompt: "我想先和蛋蛋练习去诊所挂号取药时，怎么请对方把吃药时间写下来。",
    accent: "#6e96b8",
    roofColor: "#7ea8c7",
    icon: "✚",
    cutoutFile: "scene-clinic-desk.webp",
  },
  "barber-shop": {
    id: "barber-shop",
    spread: 1,
    title: "温暖理发店",
    role: "理发师",
    goal: "练习清楚表达“只修一点点 / 不要推太短”，并温和拒绝不需要的办卡推销。",
    chatPrompt: "我想先和蛋蛋练习去理发店怎么说“只修一点点，不需要办卡”。",
    accent: "#c97a4b",
    roofColor: "#d48857",
    icon: "✂",
    cutoutFile: "scene-barber-shop.webp",
  },
  "library-desk": {
    id: "library-desk",
    spread: 1,
    title: "安静图书馆",
    role: "图书管理员",
    goal: "练习在安静环境里轻声问书架位置、办理借书证或延期还书。",
    chatPrompt: "我想先和蛋蛋练习去图书馆怎么轻声向管理员问找书和借书流程。",
    accent: "#7a86b6",
    roofColor: "#8b97c7",
    icon: "📖",
    cutoutFile: "scene-library-desk.webp",
  },
  "metro-station": {
    id: "metro-station",
    spread: 2,
    title: "地铁站客服亭",
    role: "地铁站务员",
    goal: "练习闸机刷不过时的冷静求助，以及在嘈杂换乘通道里确认换乘线路与出口。",
    chatPrompt: "我想先和蛋蛋练习在地铁站刷卡进不去或找换乘路线时怎么向站务员求助。",
    accent: "#5e7a9e",
    roofColor: "#6d8bb0",
    icon: "🚇",
    cutoutFile: "scene-metro-station.webp",
  },
  "bakery-cafe": {
    id: "bakery-cafe",
    spread: 2,
    title: "街角面包房",
    role: "面包房店员",
    goal: "练习排队时不慌张地挑选面包、确认堂食或打包，以及询问配料是否含过敏原。",
    chatPrompt: "我想先和蛋蛋练习在面包房排队挑选、说明打包和确认配料时该怎么说。",
    accent: "#d4924c",
    roofColor: "#df9f57",
    icon: "🥐",
    cutoutFile: "scene-bakery-cafe.webp",
  },
};

export const BOOK_SPREADS = [
  { index: 0, title: "日常出发", subtitle: "4 个可沉浸预演场景", color: "#769469" },
  { index: 1, title: "城市探索", subtitle: "便利店 · 诊所 · 理发店 · 图书馆", color: "#d97d3b" },
  { index: 2, title: "更多旅途", subtitle: "地铁站 · 面包房 · 持续拓展", color: "#ebb544" },
] as const;

export function inferLaunchFromText(text: string): LaunchPayload {
  if (/公园|洗手间|厕所|公厕|滑梯|银杏/.test(text)) {
    return { scene: "park-restroom", difficulty: "friendly", dynamic: true, autoEnter: true };
  }
  if (/公交|17路|乘车码|人民广场|坐几站|下车/.test(text)) {
    return { scene: "bus-route", difficulty: "friendly", dynamic: true, autoEnter: true };
  }
  if (/办事|窗口|流程|步骤|写下来|申请单|社区/.test(text)) {
    return { scene: "service-counter", difficulty: "direct", dynamic: true, autoEnter: true };
  }
  return { scene: "tea-shop", difficulty: "direct", dynamic: true, autoEnter: true };
}
