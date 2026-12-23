type Turn = { line: string; choices: readonly string[]; hint: string; title?: string };

export type Scene = {
  id: string;
  title: string;
  role: string;
  goal: string;
  view: string;
  turns: readonly [Turn, ...Turn[]];
  closing: string;
};

export const scenes: readonly Scene[] = [
  {
    id: "tea-shop", title: "奶茶店取餐", role: "奶茶店店员",
    goal: "向店员出示取餐码，拿到自己的饮品。",
    view: "前方是取餐台，台面上放着待取的杯子，后方是制作区。",
    turns: [
      { line: "你好，请问你的取餐码是多少？", choices: ["你好，取餐码是 026。", "你好，可以看一下我手机上的取餐码吗？"], hint: "可以念出号码，也可以直接把取餐码给店员看。" },
      { line: "我找到了。需要袋子吗？", choices: ["麻烦给我一个袋子。", "不用袋子，谢谢。"], hint: "需要就说“要”，不需要就说“不用”。" },
    ],
    closing: "好的，这是你的饮品。",
  },
  {
    id: "convenience", title: "便利店购物", role: "收银员",
    goal: "在收银台结账，并选一种方便的付款方式。",
    view: "左边是货架，前方是收银台，后方有带玻璃门的饮料柜。",
    turns: [
      { title: "确认商品", line: "你好，这些一起结账吗？", choices: ["是的，一起结。", "这瓶水和这个面包一起结。"], hint: "只需要告诉收银员哪些东西一起结账。" },
      { title: "选择付款方式", line: "好的，请问怎么付款？", choices: ["我用手机付款。", "我用现金，可以吗？"], hint: "选你带着的付款方式。这是模拟，不会付款。" },
    ],
    closing: "好的，结账完成了。",
  },
  {
    id: "parcel", title: "快递站取件", role: "驿站工作人员",
    goal: "出示模拟取件码，并确认包裹信息。",
    view: "前方是取件柜台，两侧和后方是按区域摆放的包裹货架。",
    turns: [
      { line: "你好，要取件的话，可以给我看一下取件码。", choices: ["你好，取件码给你看。", "你好，取件码是 374。"], hint: "演示使用虚构号码，现场也可以展示屏幕。" },
      { line: "找到了一个小纸箱。你可以先看一下面单。", choices: ["我核对一下。", "谢谢，我看看是不是我的。"], hint: "可以对照系统的包裹信息，发现不符就先问工作人员。" },
    ],
    closing: "好的，确认后就可以拿走。",
  },
  {
    id: "library", title: "图书馆咨询", role: "图书管理员",
    goal: "问清想找的书在哪一层，并确认怎么到那里。",
    view: "近处是阅览桌，前方是咨询台，后面的书架沿通道排开。",
    turns: [
      { line: "你好，请问你要找哪一类书？", choices: ["我想找一本科普书。", "我想找天文学的书，请问在哪儿？"], hint: "说出书名或大致主题就可以。" },
      { line: "这一类书在二楼。楼梯和电梯都在大厅右边。", choices: ["谢谢，我从右边上去。", "请问到了二楼，往哪边走？"], hint: "听清了可以致谢。想问细一点，也可以再确认一次。" },
    ],
    closing: "到二楼后左转，靠窗的书架就是。",
  },
  {
    id: "campus", title: "校园问路", role: "校园同学",
    goal: "问清教学楼的方向，记住一个容易识别的地标。",
    view: "近处是指路牌，前方步道在树荫下分岔，远处能看到教学楼。",
    turns: [
      { line: "你好，你在找哪栋楼？", choices: ["请问一号教学楼怎么走？", "你好，我在找一号教学楼。"], hint: "先说清想去的地方，就足够开始问路。" },
      { line: "沿这条路直走，看到右边的红砖楼就到了。", choices: ["谢谢，直走找红砖楼。", "请问要走到路口再转弯吗？"], hint: "复述一个地标，或者确认自己没听清的部分。" },
    ],
    closing: "一直直走就行，红砖楼就在右边。",
  },
  {
    id: "restaurant", title: "餐厅点餐", role: "餐厅服务员",
    goal: "点一份食物，并说明一个口味偏好。",
    view: "近处是餐桌，左侧是座位，前方通道通向餐厅服务台。",
    turns: [
      { line: "你好，请问想点什么？", choices: ["我想点一份番茄鸡蛋面。", "你好，我要这份番茄鸡蛋面。"], hint: "可以说菜名，也可以指着菜单请对方确认。" },
      { line: "好的，口味有需要备注的吗？", choices: ["麻烦不要放辣。", "按平常的做法就可以。"], hint: "如果有偏好，可以简短说出来。" },
    ],
    closing: "好的，已经记下了，请稍等。",
  },
  {
    id: "supermarket", title: "超市询问商品", role: "超市理货员",
    goal: "询问商品的位置，找到对应的货架区域。",
    view: "两侧高货架形成一条长通道，前方是商品分区的指示牌。",
    turns: [
      { line: "你好，需要找什么商品吗？", choices: ["请问燕麦片在哪个货架？", "你好，我想找麦片。"], hint: "先告诉对方你在找什么。知道品牌的话，也可以补充。" },
      { line: "往前走到第三排，左边是麦片区。", choices: ["谢谢，我去第三排看看。", "请问是从这边数第三排吗？"], hint: "如果不确定怎么数货架，可以先请对方指一下方向。" },
    ],
    closing: "对，从这里往前数第三排。",
  },
  {
    id: "bus", title: "公交出行询问", role: "公交司机",
    goal: "在上车前确认方向，并问清在哪里下车。",
    view: "近处是站牌和候车棚，前方是停靠的公交车，远处是道路和建筑。",
    turns: [
      { line: "你好，请问你要到哪一站？", choices: ["请问这趟车到图书馆站吗？", "你好，我想去图书馆站。"], hint: "报出站名，等司机确认方向再决定是否上车。" },
      { line: "到的。从这里坐三站。", choices: ["谢谢，我会留意报站。", "请问车上会显示下一站吗？"], hint: "你可以选择听报站，也可以看屏幕上的站名。" },
    ],
    closing: "会显示站名，也有报站提示。",
  },
  {
    id: "hospital", title: "医院服务窗口咨询", role: "服务台工作人员",
    goal: "询问自助报到机的位置。练习范围是大厅服务流程。",
    view: "前方是服务窗口，右边有座椅与机器，走廊通往大厅深处。",
    turns: [
      { line: "你好，需要找哪个服务区域？", choices: ["请问自助报到机在哪里？", "你好，我想找一下报到机。"], hint: "只需要说明你要找的服务位置。" },
      { line: "在大厅右侧，靠近那排椅子。", choices: ["谢谢，我去右边看看。", "请问操作不熟悉可以找谁？"], hint: "想请人指一下操作位置，可以直接问工作人员。" },
    ],
    closing: "右边的引导台也可以帮你指路。",
  },
  {
    id: "event", title: "校园活动报名", role: "活动志愿者",
    goal: "确认活动报名入口，并问到活动的时间。",
    view: "前方摆着报名桌和资料架，后方是活动入口和校园建筑。",
    turns: [
      { line: "你好，你想了解哪个活动？", choices: ["请问这里能报校园手作活动吗？", "你好，我想看看手作活动的报名方式。"], hint: "可以先了解信息，再决定报不报名。" },
      { line: "可以。活动在周六下午两点，报名说明在桌上的资料里。", choices: ["谢谢，我先看一下说明。", "如果我还没确定，可以之后再报名吗？"], hint: "看完资料以后再做决定也可以。" },
    ],
    closing: "可以，报名时间写在说明上，按自己的安排来就好。",
  },
];

export function sceneImage(id: string) {
  return `${import.meta.env.BASE_URL}pixel-scenes/${id}.webp`;
}

const drawnScenes: Record<string, string> = { "tea-shop": "tea", campus: "campus", library: "library", convenience: "store" };

export function scenePicture(id: string) {
  return drawnScenes[id] ? import.meta.env.BASE_URL + "paper/" + drawnScenes[id] + ".webp" : sceneImage(id);
}

const sceneKeywords: readonly [string, RegExp][] = [
  ["convenience", /便利店|收银台/], ["tea-shop", /奶茶|取餐码/], ["parcel", /快递|取件|包裹/],
  ["library", /图书馆|借书|找书/], ["restaurant", /餐厅|点餐/], ["supermarket", /超市|货架/],
  ["bus", /公交|巴士/], ["hospital", /医院|导诊|挂号/], ["event", /活动报名|社团报名/],
  ["campus", /校园问路|教学楼/],
];

export function invitedScene(situation: string) {
  const titleMatch = scenes.find(scene => situation.includes(scene.title));
  if (titleMatch) return titleMatch;
  const match = sceneKeywords.find(([, words]) => words.test(situation));
  return match && scenes.find(scene => scene.id === match[0]);
}
