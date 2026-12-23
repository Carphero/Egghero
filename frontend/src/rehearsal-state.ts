import type { Scene } from "./scenes";

export const difficulties = {
  friendly: "友好",
  ordinary: "普通",
  complex: "复杂",
} as const;

export const difficultyDetails = {
  friendly: "问题更简短，给你更多可选提示。",
  ordinary: "先练习常见的交流步骤。",
  complex: "会遇到一个可以处理的小变化。",
} as const;

export type Difficulty = keyof typeof difficulties;
export type Phase = "prepare" | "role" | "help" | "paused" | "review" | "ended";
export type Message = { speaker: "role" | "user"; text: string; cue?: string };
type Prompt = { text: string; cue?: string; choices: readonly string[]; hint: string };
type SceneRules = {
  cues: readonly string[];
  accepts: readonly RegExp[];
  clarify: readonly string[];
  complication: Prompt;
};

function variation(text: string, hint: string, choices: readonly string[], cue?: string): Prompt {
  return { text, hint, choices, cue };
}

const rules: Record<string, SceneRules> = {
  "tea-shop": {
    cues: ["店员停下手里的动作，等你出示取餐码。", "店员把杯子放到取餐台上。"],
    accepts: [/\d|[零一二三四五六七八九十]+号|手机|给你看|出示|取餐码是/u, /要|用|袋|谢谢|麻烦|好/u],
    clarify: ["可以打开下单页面看看订单详情，取餐码一般在这里。找到后给我看就可以，我等你。", "要袋子的话我可以帮你装。你也可以直接拿这杯饮品。"],
    complication: variation("这杯还在制作，大约还要等几分钟。你想在这儿等，还是一会儿再过来？",
      "可以选原地等，也可以先问什么时候回来。", ["我在这儿等一会儿。", "请问大概什么时候可以取？"], "店员看了一眼制作台。"),
  },
  convenience: {
    cues: ["收银员把扫码器放到柜台上。", "收银员把付款码屏幕转向你。"],
    accepts: [/结|买|一起|分开|这[些瓶个件]|是|^好/u, /手机|现金|扫码|支付|付|卡/u],
    clarify: ["可以把今天想买的东西放在这边，其他的先留在旁边。", "你可以用手机扫码。想用现金也可以跟我说。"],
    complication: variation("这件商品的条码扫不出来，我可以去核对一下，你方便稍等吗？",
      "可以选择等一下，也可以先结其他商品。", ["我可以等。", "可以先结其他商品吗？"], "收银员试扫一次，屏幕没有跳出价格。"),
  },
  parcel: {
    cues: ["工作人员把手放在查询键盘上。", "工作人员把包裹转到面单朝向你。"],
    accepts: [/取件码|号码|\d|给你看|出示/u, /看|对|是|确认|核|谢/u],
    clarify: ["你可以先打开取件通知，给我看通知上的取件码。", "可以核对一下包裹信息，有不一致的地方先告诉我。"],
    complication: variation("相邻货架有两个相似的包裹。可以再对一下通知里的货架号吗？",
      "先打开取件通知确认货架号。", ["我打开通知核对一下。", "请问货架号在哪里看？"]),
  },
  library: {
    cues: ["管理员把手里的书合上，留出时间听你说。", "管理员指向大厅右边。"],
    accepts: [/书|科普|天文|文学|小说|历史|资料|教材/u, /谢|右|哪|楼|怎么|知道|好/u],
    clarify: ["告诉我一个书名或大致主题都可以。", "可以从大厅右侧坐电梯到二楼，到二楼后也有指示牌。"],
    complication: variation("这类书有一部分正在整理。你想先看看同类书，还是查一下有没有电子版？",
      "可以选自己想看的版本，也可以先找其他书。", ["我先看同类书。", "想查一下电子版。"]),
  },
  campus: {
    cues: ["同学停下脚步。", "同学指向右边的红砖楼。"],
    accepts: [/楼|路|哪|找|怎么走|教室|去/u, /谢|直|红砖|哪|转|好/u],
    clarify: ["你可以告诉我楼名，或把地图上的位置指给我看。", "从这里一直直走，到右边的红砖楼就可以停下。"],
    complication: variation("原来那条小路正在维修，可以从前面的主路绕一下。需要我再指一次吗？",
      "可以问要在哪里转弯，或复述你记住的地标。", ["请再指一下。", "我从前面的主路走，谢谢。"]),
  },
  restaurant: {
    cues: ["服务员把菜单放在桌上。", "服务员拿着点单本，等你确认口味。"],
    accepts: [/点|份|面|饭|菜|菜单|这[个份道]|吃/u, /辣|清淡|少|不要|平常|可以|好|谢/u],
    clarify: ["你可以说菜名，也可以直接指给我看。", "如果没有口味要求，我按平常的做法记。"],
    complication: variation("这道菜刚好卖完了。你想再看一眼菜单，还是看看另一份相近的菜？",
      "可以先看看菜单，再决定要不要换。", ["麻烦给我看一下菜单。", "有什么相近的菜？"]),
  },
  supermarket: {
    cues: ["理货员放下正在摆放的纸盒。", "理货员抬手指向前方的货架。"],
    accepts: [/燕麦|麦片|商品|货|找|放|哪/u, /谢|排|左|右|怎么|好/u],
    clarify: ["可以告诉我要找的商品名，也可以给我看商品包装。", "从这里往前数三排，货架左侧有麦片区的标牌。"],
    complication: variation("常见的那一款今天缺货。你想看看其他款，还是先记下货架位置？",
      "可以礼貌地说要看看其他款，也可以选择先离开。", ["我看看其他款。", "先记下位置就好，谢谢。"]),
  },
  bus: {
    cues: ["公交停在站内，司机等你说站名。", "车门旁的屏幕上显示了站点信息。"],
    accepts: [/站|到|去|路线|趟|图书馆/u, /谢|下车|报站|显示|知道|好/u],
    clarify: ["可以把站名读给我听，也可以给我看手机上的站名。", "车上有语音报站，车门旁的屏幕也会显示站名。"],
    complication: variation("今天临时绕行，这个站要在前一站下，再走一小段。你想确认一下下车站名吗？",
      "先确认站名，再决定是否上车。", ["请问前一站叫什么？", "我先看看站牌，谢谢。"]),
  },
  hospital: {
    cues: ["服务台工作人员抬起头，等你说想去哪里。", "工作人员朝大厅右手边示意。"],
    accepts: [/报到|机器|服务|窗口|哪里|挂号|大厅/u, /谢|右|问|找|看到|好/u],
    clarify: ["如果你想找自助报到机，我可以先给你指一下方向。", "大厅右边设有引导台，可以在那儿询问操作流程。"],
    complication: variation("这边的报到机暂停使用了。可以去右边的人工窗口，需要我指一下吗？",
      "这里只练习问路。可以问窗口的位置或在哪里排队。", ["请问人工窗口在哪里？", "请问从哪里排队？"]),
  },
  event: {
    cues: ["志愿者把报名资料往前挪了一点。", "志愿者把写有时间的活动单放到桌面上。"],
    accepts: [/活动|手作|报名|看看|参加/u, /谢|看|报名|时间|确定|好/u],
    clarify: ["可以说想参加的活动名，或者指一下你看到的海报。", "你可以先看报名说明，决定好了再报名。"],
    complication: variation("周六这一场快满了，周日还有名额。你想先了解两场的时间吗？",
      "可以先问时间，了解后再决定。", ["请问周日几点？", "我先记下时间，回去想想。"]),
  },
};

export const supportNote = "可以先停在这里。想好以后，再按你舒服的方式继续。";

export function createTemporaryScene(goal: string, role: string): Scene {
  return {
    id: "temporary",
    title: "临时预演",
    role,
    goal,
    view: "这个情境由你提供。可以按自己想练习的方式开口。",
    turns: [
      { line: "你好，你想先跟我说什么？", choices: ["你好，我想先说明一下我的情况。", "我想先问一个问题，可以吗？"],
        hint: "试着说一句你希望对方先知道的话。" },
      { line: "我听到了。你希望我接下来怎么配合？", choices: ["可以先给我一点时间吗？", "可以再具体说一下下一步吗？"],
        hint: "如果你希望对方解释、确认，或给你一点时间，可以直接说出来。" },
    ],
    closing: "好的，谢谢你告诉我。",
  };
}

type StepStart = { messageCount: number; replies: number; helpUsed: number; variationUsed: boolean };

export type Practice = {
  phase: Phase;
  difficulty: Difficulty;
  messages: readonly Message[];
  prompt: Prompt | null;
  step: number;
  variationUsed: boolean;
  variationPending: boolean;
  helpUsed: number;
  replies: number;
  stepStart: StepStart;
  stuckStep: number | null;
  stuckStart: StepStart | null;
  finishReason?: "completed" | "stopped" | "safety";
};

export type Action =
  | { type: "start" | "help" | "pause" | "resume" | "restart" | "end" | "finish-review" }
  | { type: "difficulty"; value: Difficulty }
  | { type: "reply"; text: string }
  | { type: "mark-stuck" }
  | { type: "retry-stuck" };

export function prepare(difficulty: Difficulty = "ordinary"): Practice {
  return { phase: "prepare", difficulty, messages: [], prompt: null, step: 0, variationUsed: false,
    variationPending: false, helpUsed: 0, replies: 0,
    stepStart: { messageCount: 0, replies: 0, helpUsed: 0, variationUsed: false },
    stuckStep: null, stuckStart: null };
}

function scenePrompt(scene: Scene, step: number, difficulty: Difficulty): Prompt {
  const base = scene.turns[step];
  const text = difficulty === "friendly" && scene.id === "tea-shop" && step === 0
    ? "你好，方便给我看一下取餐码吗？" : base.line;
  return { text, choices: base.choices, hint: base.hint, cue: rules[scene.id]?.cues[step] };
}

function showPrompt(state: Practice, prompt: Prompt): Practice {
  return {
    ...state,
    prompt,
    messages: [...state.messages, { speaker: "role", text: prompt.text, cue: prompt.cue }],
  };
}

function review(state: Practice, reason: Practice["finishReason"]): Practice {
  return { ...state, phase: "review", prompt: null, finishReason: reason };
}

function command(text: string): Action["type"] | undefined {
  const phrase = text.trim().replace(/^(?:蛋蛋)[，,：:\s]*/, "").replace(/[。！!？?，,]+$/u, "");
  if (/^(?:今天)?(?:我们)?(?:就)?(?:先到这里|结束预演|退出预演|我不想继续(?:了)?|不练了)(?:吧|啦)?$/u.test(phrase)) return "end";
  if (/^(?:我想)?(?:先)?(?:暂停(?:预演)?|停一下|休息一下)(?:吧)?$/u.test(phrase)) return "pause";
  if (/^(?:可以)?(?:继续(?:预演)?|我准备好了)(?:了|吧)?$/u.test(phrase)) return "resume";
  if (/^(?:我)?(?:需要(?:帮助|提示)|不知道(?:该|应该)?怎么(?:回答|说|开口)|可以给我(?:帮助|提示)吗|看看其他说法)$/u.test(phrase)) return "help";
  return undefined;
}

function reply(scene: Scene, state: Practice, text: string): Practice {
  const raw = text.trim();
  if (!raw || !state.prompt) return state;
  const action = command(raw);
  if (action === "help" || action === "end" || action === "pause" || action === "resume") {
    return practiceReducer(scene, state, { type: action });
  }
  if (state.phase !== "role") return state;
  if (/我(?:现在)?(?:要自杀|想自杀|要伤害自己|想伤害自己)|我(?:现在)?(?:要|想)杀人/u.test(raw)) {
    return review(state, "safety");
  }

  const next: Practice = {
    ...state,
    replies: state.replies + 1,
    messages: [...state.messages, { speaker: "user", text: raw }],
  };
  const config = rules[scene.id];
  const accepts = config?.accepts[state.step];
  const clarification = config?.clarify[state.step];
  const missingCode = scene.id === "tea-shop" && state.step === 0
    && /(?:不知道|没找到|找不到|忘了|没有).*(?:哪|看|码|号)|(?:码|号).*(?:找不到|忘了)/u.test(raw);
  if (!state.variationPending && clarification && (missingCode || (accepts && !accepts.test(raw)))) {
    const prefix = state.difficulty === "friendly" ? "慢慢来。" : "";
    return showPrompt(next, { ...state.prompt, text: prefix + clarification, cue: undefined });
  }

  if (state.variationPending && /(?:不|没)知道|没听清|(?:怎么|哪里|在哪).*(?:看|查)/u.test(raw)) {
    return showPrompt(next, { ...state.prompt, text: state.prompt.hint, cue: undefined });
  }

  if (state.step === scene.turns.length - 1) {
    const closing = scene.id === "tea-shop" && !/不用|不要|不需要|没带/u.test(raw) && /要.*袋|给我.*袋|装.*袋/u.test(raw)
      ? "好的，我帮你装进袋子，这是你的饮品。" : scene.closing;
    return review(showPrompt(next, { ...state.prompt, text: closing, cue: undefined }), "completed");
  }

  if (state.difficulty === "complex" && !state.variationUsed) {
    const complication = config?.complication ?? variation(
      "我刚才没听清最后一句，你方便用自己的方式再说一遍吗？",
      "也可以把想说的重点写下来给对方看。", ["我再说一次。", "可以看一下我写的这句话吗？"],
    );
    return showPrompt({ ...next, variationUsed: true, variationPending: true }, complication);
  }

  const step = state.step + 1;
  const stepStart = { messageCount: next.messages.length, replies: next.replies,
    helpUsed: next.helpUsed, variationUsed: next.variationUsed };
  return showPrompt({ ...next, step, stepStart, variationPending: false }, scenePrompt(scene, step, state.difficulty));
}

export function practiceReducer(scene: Scene, state: Practice, action: Action): Practice {
  switch (action.type) {
    case "start":
      return state.phase === "prepare"
        ? showPrompt({ ...state, phase: "role" }, scenePrompt(scene, 0, state.difficulty)) : state;
    case "help":
      return state.phase === "role" ? { ...state, phase: "help", helpUsed: state.helpUsed + 1 } : state;
    case "pause":
      return state.phase === "role" || state.phase === "help" ? { ...state, phase: "paused" } : state;
    case "resume":
      return state.phase === "paused" || state.phase === "help" ? { ...state, phase: "role" } : state;
    case "restart":
      return prepare(state.difficulty);
    case "difficulty":
      return { ...state, difficulty: action.value };
    case "end":
      return state.phase === "role" || state.phase === "paused" || state.phase === "help"
        ? review(state, "stopped") : state;
    case "finish-review":
      return state.phase === "review" ? { ...state, phase: "ended" } : state;
    case "reply":
      return reply(scene, state, action.text);
    case "mark-stuck":
      if (state.phase !== "role" && state.phase !== "help" && state.phase !== "paused") return state;
      return { ...state, stuckStep: state.step, stuckStart: state.stepStart };
    case "retry-stuck": {
      const { stuckStep, stuckStart } = state;
      if (stuckStep === null || !stuckStart || state.phase === "prepare" || state.finishReason === "safety") return state;
      return showPrompt({
        ...state,
        phase: "role",
        step: stuckStep,
        stepStart: stuckStart,
        messages: state.messages.slice(0, stuckStart.messageCount),
        variationUsed: stuckStart.variationUsed,
        variationPending: false,
        helpUsed: stuckStart.helpUsed,
        replies: stuckStart.replies,
        finishReason: undefined,
      }, scenePrompt(scene, stuckStep, state.difficulty));
    }
  }
}
