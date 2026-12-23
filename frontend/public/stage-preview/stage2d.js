const CUTOUT_BASE = '../art/papercraft/cutouts/';

export const SCENES = {
  'tea-shop': {
    id: 'tea-shop',
    title: '纸艺奶茶店',
    role: '奶茶店店员',
    thumb: 'tea-kiosk.webp',
    bg: 'tea-counter-bg.webp',
    goal: '按自己的节奏看菜单、点单、修改糖度冰量、核对订单并取餐。',
    cta: '走进奶茶店',
    difficulties: [
      { id: 'direct', label: '直接配合', desc: '温和耐心、顺着节奏聊' },
      { id: 'clarifying', label: '温和追问一步', desc: '确认糖度冰量或哪一杯' },
    ],
    defaultDifficulty: 'direct',
    greet: () => '你好，请问想喝点什么？慢慢看菜单，不着急。',
    characterFor: (_diff, state) => (state.emotion === 'serve' ? 'clerk-serve.webp' : 'clerk-smile.webp'),
    quickChips: (state) => {
      if (state.phase === 'pickup') return ['谢谢，我来领取饮品。', '请问这杯是我的吗？'];
      if (state.items.length) return ['就这些，请帮我核对订单。', '改成半糖少冰可以吗？', '我想换成柠檬果茶。'];
      return ['可以看看菜单吗？', '我要一杯珍珠奶茶，半糖少冰', '有什么不那么甜的推荐吗？'];
    },
    helpSuggestions: () => [
      '可以看看菜单吗？',
      '我想要一杯珍珠奶茶，半糖少冰。',
      '请再帮我核对一下现在的订单。',
    ],
    props: (state) => [
      { file: 'tea-pearl.webp', label: '点珍珠奶茶', action: 'say', text: '我要一杯珍珠奶茶，半糖少冰' },
      { file: 'tea-jasmine.webp', label: '点茉莉奶绿', action: 'say', text: '我要一杯茉莉奶绿，三分糖去冰' },
      { file: 'tea-lemon.webp', label: '点柠檬果茶', action: 'say', text: '我要一杯柠檬果茶，少冰' },
      {
        file: 'tea-ticket.webp',
        label: state.phase === 'pickup' ? '出示取餐码领取' : state.items.length ? '模拟付款并制作' : '查看大字菜单',
        highlight: state.phase === 'pickup' || state.items.length > 0,
        action: state.phase === 'pickup' ? 'tea-collect' : state.items.length ? 'tea-pay' : 'tea-menu',
      },
    ],
  },

  'park-restroom': {
    id: 'park-restroom',
    title: '公园 · 问洗手间',
    role: '保洁阿姨 / 公园保安',
    thumb: 'park-gate.png',
    bg: 'park-ginkgo-bg.jpg',
    goal: '在公园银杏步道向保洁阿姨或保安问清红房子公厕的方向、地标（黄滑梯）与位置。',
    cta: '走进银杏步道',
    difficulties: [
      { id: 'friendly', label: '一、友好耐心', desc: '保洁阿姨停下扫帚慢说' },
      { id: 'brief', label: '二、简短忙碌', desc: '推垃圾车，问一句答一句' },
      { id: 'distracted', label: '三、分心听不清', desc: '戴耳机把洗手间听成洗手池' },
      { id: 'rushed', label: '四、快节奏先反问', desc: '保安指挥停车，语速快' },
      { id: 'friction', label: '五、进阶·误解摩擦', desc: '被误会跟在后头（随时可暂停）', friction: true },
    ],
    defaultDifficulty: 'friendly',
    roleFor: (diff) => (diff === 'rushed' ? '公园保安师傅' : '公园保洁阿姨'),
    greet: (diff) => ({
      friendly: '小伙子，找什么呢？慢慢说，我正好歇会儿。',
      brief: '嗯？找什么呢？（手里还在扫银杏叶）',
      distracted: '（戴着一边耳机哼歌，摘下一边）啊？你刚说什么？',
      rushed: '去哪儿？说！（一边挥手示意电动车往边上停）',
      friction: '你跟着我干什么？（停下把落叶往袋子里装）',
    }[diff] || '小伙子，找什么呢？'),
    characterFor: (diff) => (diff === 'rushed' ? 'park-guard.png' : 'park-auntie.png'),
    quickChips: (state) => {
      if (state.difficulty === 'friction' && !state.frictionResolved) {
        return ['对不起，我看您在忙没敢打断，我想找洗手间。', '我手机地图上有，就是红房子公厕。'];
      }
      if (state.difficulty === 'distracted' && state.misheardOnce) {
        return ['不是洗手池，是洗手间、厕所。', '请问中间要拐弯吗？'];
      }
      if (state.difficulty === 'rushed') {
        return ['师傅，请问洗手间在哪边？', '过了黄滑梯一直走，在路左边吗？', '谢谢师傅，我贴着边走。'];
      }
      return ['阿姨您好，请问洗手间在哪边？', '一直往前走，过了黄滑梯就是红房子吗？', '红房子在路的左边还是右边？'];
    },
    helpSuggestions: (state) => (state?.difficulty === 'rushed' ? [
      '师傅，洗手间是红房子吗？',
      '一直往前走不用拐弯，在左边对吧？',
      '谢谢师傅，我现在就过去。',
    ] : [
      '阿姨，请问洗手间怎么走？',
      '一直往前走，过了黄滑梯就是红房子吗？',
      '红房子在路的左边还是右边呀？',
    ]),
    props: () => [
      { file: 'park-prop-01.png', label: '出示手机便签', action: 'cue', text: '您好，请问「红房子公厕」怎么走？' },
      { file: 'park-prop-02.png', label: '确认带纸巾', action: 'say', text: '我自己带纸巾了，请问里面有纸吗？' },
      { file: 'park-prop-03.png', label: '确认直走方向', action: 'say', text: '请问中间要拐弯吗，还是照直走？' },
      { file: 'park-prop-04.png', label: '确认红房子位置', action: 'say', text: '红房子是在路的左边还是右边呀？' },
    ],
  },

  'bus-route': {
    id: 'bus-route',
    title: '公交站 · 问路',
    role: '17 路公交司机师傅',
    thumb: 'bus-stop.png',
    bg: 'bus-interior-bg.jpg',
    goal: '上 17 路公交车刷 2 元乘车码，向司机确认「人民广场东门」坐四站、过三个红绿灯、后门下车。',
    cta: '登上 17 路公交',
    difficulties: [
      { id: 'friendly', label: '一、友好耐心', desc: '进站停稳回头耐心讲' },
      { id: 'brief', label: '二、简短忙碌', desc: '盯前方路况，简短回答' },
      { id: 'distracted', label: '三、分心听不清', desc: '听岔成“人民公园”需纠正' },
      { id: 'rushed', label: '四、快节奏先反问', desc: '早高峰晚点，语速快' },
      { id: 'friction', label: '五、进阶·误解摩擦', desc: '没听见刷卡声（随时可暂停）', friction: true },
    ],
    defaultDifficulty: 'friendly',
    greet: (diff) => ({
      friendly: '你好，刷乘车码滴一下就行。请问到哪一站呀？',
      brief: '上车刷卡往里走。问什么？',
      distracted: '（刚回头招呼完老人）哎，刚才谁问去哪儿来着？',
      rushed: '到哪儿？先说去哪儿！别堵门口！',
      friction: '先刷卡！站门口干什么？',
    }[diff] || '你好，请问到哪一站？'),
    characterFor: () => 'bus-driver.png',
    quickChips: (state) => {
      if (state.difficulty === 'friction' && !state.frictionResolved) {
        return ['我刷了乘车码，刚才滴了一声，我再刷一次。', '不好意思，我这就往里走，请问人民广场东门坐几站？'];
      }
      if (state.difficulty === 'distracted' && state.misheardOnce) {
        return ['不是人民公园，是人民广场东门。', '请问要过三个红绿灯、坐四站吗？'];
      }
      return ['师傅您好，这车到人民广场东门吗？', '请问坐几站，是从后门下吗？', '下一站是东门吗？'];
    },
    helpSuggestions: () => [
      '师傅您好，请问这车到人民广场东门吗？',
      '请问要坐几站，是从后门下车吗？',
      '我把手机备忘录给您看一下：四站，人民广场东门。',
    ],
    props: (state) => [
      {
        file: 'bus-prop-01.png',
        label: state.cardScanned ? '已刷码 2 元 ✓' : '刷乘车码（滴）',
        highlight: !state.cardScanned,
        action: 'bus-scan',
      },
      { file: 'bus-prop-02.png', label: '出示备忘录', action: 'cue', text: '17 路 · 过 3 个红绿灯 · 坐 4 站 · 人民广场东门（后门下）' },
      { file: 'bus-prop-03.png', label: '按铃准备下车', action: 'say', text: '谢谢师傅，下一站人民广场东门我从后门下。' },
      { file: 'bus-prop-04.png', label: '确认站牌与站数', action: 'say', text: '请问是线路图第四个红点、人民广场东门对吧？' },
    ],
  },

  'service-counter': {
    id: 'service-counter',
    title: '社区办事窗口',
    role: '社区窗口工作人员',
    thumb: 'library-cottage.webp',
    bg: 'counter-bg.webp',
    goal: '练习请工作人员放慢语速、确认办理流程，或把关键步骤写下来带走。',
    cta: '走到办事窗口',
    difficulties: [
      { id: 'direct', label: '直接配合', desc: '直接清楚说明或写下步骤' },
      { id: 'clarifying', label: '温和追问一步', desc: '先问你想看全部还是某一步' },
    ],
    defaultDifficulty: 'direct',
    greet: () => '你好，你想了解办理流程吗？不用着急，可以慢慢说。',
    characterFor: () => 'counter-staff.webp',
    quickChips: () => ['可以帮我写下来吗？', '可以慢一点，一次说一个步骤吗？', '请问第一步要先做什么？'],
    helpSuggestions: () => [
      '可以慢一点，一次告诉我一个步骤吗？',
      '可以把办理步骤写下来给我看吗？',
      '我想确认一下现在要填什么。',
    ],
    props: () => [
      { file: 'tea-ticket.webp', label: '请对方写下步骤', action: 'say', text: '可以帮我把办理步骤写下来吗？' },
      { file: 'park-prop-01.png', label: '放大提示卡', action: 'cue', text: '你好，麻烦说慢一点，或者帮我把步骤写下来，谢谢。' },
    ],
  },
};

export const BUS_STOPS = [
  { idx: 1, name: '始发站' },
  { idx: 2, name: '人民公园' },
  { idx: 3, name: '百货大楼' },
  { idx: 4, name: '人民广场东门', target: true },
  { idx: 5, name: '火车站' },
];

/**
 * Local responsive dialogue simulator matching backend/rehearsal.py rules
 * Used automatically when backend isn't reachable so the standalone preview works 100% offline.
 */
export function simulateLocalTurn(sceneId, state, text) {
  const diff = state.difficulty;
  const addLandmark = (lm) => {
    if (!state.landmarks.includes(lm)) state.landmarks.push(lm);
  };

  if (sceneId === 'tea-shop') {
    if (/珍珠/.test(text)) { state.items.push('珍珠奶茶'); state.emotion = 'smile'; return '好的，一杯珍珠奶茶半糖少冰已经记下啦，还需要别的，或者点右侧取餐卡模拟付款吗？'; }
    if (/茉莉|奶绿/.test(text)) { state.items.push('茉莉奶绿'); state.emotion = 'smile'; return '好的，茉莉奶绿清香不腻，已经记在订单里啦。'; }
    if (/柠檬|果茶/.test(text)) { state.items.push('柠檬果茶'); state.emotion = 'smile'; return '柠檬果茶很清爽！已经帮您记好咯。'; }
    if (/半糖|少冰|去冰|三分/.test(text)) { state.emotion = 'listen'; return '没问题，已经帮您调整好糖度和冰量，可以点下方核对订单。'; }
    if (/菜单|推荐|什么好喝/.test(text)) { state.emotion = 'smile'; return '我们有珍珠奶茶 12 元、茉莉奶绿 10 元、柠檬果茶 9 元；不爱太甜推荐茉莉奶绿。'; }
    if (/核对|结账|付款/.test(text)) { state.emotion = 'listen'; return '好的，请核对订单，点击下方「模拟付款并制作」就可以准备饮品啦。'; }
    if (/领|谢谢/.test(text)) { state.emotion = 'serve'; return '不客气，这是您的饮品，慢慢享用！'; }
    state.emotion = 'smile';
    return '可以慢慢来，想看菜单、问口味或者点一杯饮品都可以直接告诉我。';
  }

  if (sceneId === 'service-counter') {
    if (/写|纸|看字/.test(text)) {
      addLandmark('已获取书面三步骤');
      state.emotion = 'serve';
      return '好的，我帮您写下来：① 取一张申请单；② 填写必填项；③ 把填好的单子交到窗口。';
    }
    if (/慢|一步/.test(text)) {
      addLandmark('第一步：取申请单');
      state.emotion = 'listen';
      return '好，我们一步一步来。第一步，先在这里取一张申请单就行，不用急。';
    }
    state.emotion = 'listen';
    return '办理一共三步：取申请单、填必填项、交回窗口。需要我写下来给您带走吗？';
  }

  if (sceneId === 'park-restroom') {
    if (diff === 'friction' && !state.frictionResolved) {
      if (/洗手间|厕所|公厕|红房子|对不起|不是|地图/.test(text)) {
        state.frictionResolved = true;
        addLandmark('红房子公厕');
        state.emotion = 'serve';
        return '哦，找厕所啊，早说嘛。顺着前面路一直走，红墙灰顶那个房子就是。';
      }
      state.emotion = 'listen';
      return '问路就直说，别支支吾吾跟在后头，我还以为你要翻垃圾袋呢。你到底找哪儿？';
    }
    if (diff === 'distracted' && !state.misheardOnce && /洗手间/.test(text) && !/厕所|不是洗手池/.test(text)) {
      state.misheardOnce = true;
      state.emotion = 'listen';
      return '（没听清）啊？洗手池？你是要找洗手池吗？';
    }
    if (/左边|右边|哪边/.test(text)) {
      addLandmark('路左边');
      state.emotion = 'serve';
      return diff === 'brief' ? '左边。' : diff === 'rushed' ? '左边！贴着边走！' : '在路的左边，红墙很显眼，门口还有大梧桐树。';
    }
    if (/拐弯|直走|照直/.test(text)) {
      addLandmark('直走不拐弯');
      state.emotion = 'serve';
      return diff === 'brief' ? '不用拐。' : diff === 'rushed' ? '不用拐！直走！别站路中间。' : '不用拐弯，顺着银杏道一直往前走就行。';
    }
    if (/纸/.test(text)) {
      state.emotion = 'smile';
      return '里面一般有纸，不过有时候会用完，你自己带了纸巾就最稳妥啦。';
    }
    addLandmark('过黄滑梯 → 红房子');
    state.emotion = 'serve';
    if (diff === 'brief') return '一直往前走，看到红房子就是。';
    if (diff === 'rushed') return '厕所是吧？红房子！一直走，过了黄滑梯就看见了！';
    if (diff === 'distracted') { state.misheardOnce = false; return '哦——厕所啊！我刚听成洗手池了。一直往前走，过黄滑梯看到红墙灰顶就是。'; }
    return '顺着这条银杏道一直往前走，经过儿童乐园的黄色滑梯别拐弯，再走一分钟看到路左边红墙灰顶的就是公厕。';
  }

  if (sceneId === 'bus-route') {
    if (diff === 'friction' && !state.frictionResolved) {
      if (/刷|滴|码|对不起/.test(text)) {
        state.frictionResolved = true;
        state.cardScanned = true;
        addLandmark('已刷 2 元乘车码');
        state.emotion = 'listen';
        return '行行，刷上了就往里走别堵门。人民广场东门坐四站，听报站就行。';
      }
      state.emotion = 'listen';
      return '你到底刷没刷卡？我刚才没听见响，把乘车码对准刷卡机再滴一下！';
    }
    if (diff === 'distracted' && !state.misheardOnce && /人民广场|广场/.test(text) && !/不是.*公园/.test(text)) {
      state.misheardOnce = true;
      state.emotion = 'listen';
      return '（车厢有点吵）人民公园？你说去人民公园吗？';
    }
    if (/刷|乘车码|滴/.test(text)) {
      state.cardScanned = true;
      addLandmark('已刷 2 元乘车码');
      state.emotion = 'smile';
      return '好，滴一下 2 元就行。刷完往后找黄椅子旁立柱扶好。';
    }
    if (/后门|下车|报站/.test(text)) {
      addLandmark('报站后门下车');
      state.emotion = 'serve';
      return diff === 'brief' ? '后门下，会报站。' : '前门上、后门下，报站器会喊「人民广场东门」，停稳再起身。';
    }
    if (/几站|红点|下一站/.test(text)) {
      addLandmark('坐四站（第 4 个红点）');
      state.emotion = 'listen';
      return diff === 'brief' ? '四站，第四个红点。' : diff === 'rushed' ? '四站！第四个红点，自己盯着点别坐过！' : '坐四站、过三个红绿灯，抬头看线路图第四个红点就是人民广场东门。';
    }
    addLandmark('17 路 → 人民广场东门');
    state.emotion = 'smile';
    if (diff === 'brief') return '到，东门，四站。';
    if (diff === 'rushed') return '人民广场东门到！四站，过三个红绿灯，往后走别堵门！';
    if (diff === 'distracted') { state.misheardOnce = false; return '哦——人民广场东门，不是人民公园！这趟到，坐四站，后门下车。'; }
    return '到！这趟 17 路过三个红绿灯、坐四站就到人民广场东门，注意别在第二站“人民公园”提前下错啦。';
  }

  return '慢慢来，可以按自己的节奏说。';
}

export function cutoutUrl(file) {
  return CUTOUT_BASE + file;
}
