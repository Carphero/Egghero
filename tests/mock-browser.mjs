import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const output = new URL("../.local/browser/", import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: "msedge",
  executablePath: process.env.PLAYWRIGHT_EDGE_PATH,
  headless: true,
});
const errors = [];
const turns = [];
const baseUrl = process.env.EGGHERO_TEST_URL ?? "http://127.0.0.1:5182";
async function answer(page, text) {
  await page.locator("#practice-reply").fill(text);
  await page.getByRole("button", { name: "发送回应" }).click();
}

async function openHome(page) {
  await page.goto(baseUrl);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.url().endsWith("/turns")) turns.push(request.url());
  });
  await openHome(page);
  await page.getByText("Mock 模式", { exact: true }).waitFor();
  const send = page.getByRole("button", { name: "发送", exact: true });
  assert(await send.isDisabled());
  const message = page.locator("#message");
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth === innerWidth);
  await page.screenshot({ path: fileURLToPath(new URL("desktop-home.png", output)) });
  await page.setViewportSize({ width: 1280, height: 800 });
  assert(await noOverflow());
  await page.setViewportSize({ width: 1024, height: 768 });
  assert(await noOverflow());
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await noOverflow());
  await page.screenshot({ path: fileURLToPath(new URL("mobile-home.png", output)) });
  await page.setViewportSize({ width: 1046, height: 881 });
  const opening = "今天我买奶茶的时候不太顺心";
  await message.fill(opening);
  await send.click();
  await page.getByRole("heading", { name: "陪伴聊天", exact: true }).waitFor();
  await page.getByRole("status").getByText("蛋蛋正在准备回复…").waitFor();
  const assistant = page.getByRole("article", { name: "蛋蛋的回复" });
  const userMessage = page.getByRole("article", { name: "你的消息" });
  await assistant.getByText("买奶茶的时候不太顺心，听起来不太好受。如果你想说，我可以听听当时发生了什么。不想细说也可以。", { exact: true }).waitFor();
  await page.getByText("可以继续聊", { exact: true }).waitFor();
  assert.equal(await userMessage.locator(".message-bubble").innerText(), opening);
  await page.screenshot({ path: fileURLToPath(new URL("chat-listening-desktop.png", output)) });
  await page.getByRole("button", { name: "首页", exact: true }).click();
  await page.getByRole("button", { name: "陪伴聊天", exact: true }).click();
  await page.getByText("可以继续聊", { exact: true }).waitFor();
  assert.equal(await assistant.count(), 1);

  await message.fill("/mock-timeout");
  await send.click();
  await page.getByRole("alert").getByText("Mock 请求超时。你可以修改消息后再试。").waitFor();
  assert.equal(await message.inputValue(), "/mock-timeout");
  await page.setViewportSize({ width: 390, height: 844 });
  await message.fill("店员没听清我说的话。");
  await send.click();
  await page.getByText("我在听。你可以接着说，也可以换个话题。", { exact: true }).waitFor();
  await page.getByText("可以继续聊", { exact: true }).waitFor();
  assert(await message.isEnabled());
  await message.fill("先聊到这里。");
  await send.click();
  await page.getByText("本轮已完成", { exact: true }).waitFor();
  assert.equal(turns.length, 4);
  assert.equal(new Set(turns).size, 1);
  assert.equal(await assistant.count(), 3);
  assert(await message.isDisabled());

  assert(await noOverflow());
  assert(await page.locator(".messages").evaluate((list) =>
    list.scrollHeight - list.scrollTop - list.clientHeight < 2,
  ));
  await page.screenshot({
    path: fileURLToPath(new URL("chat-listening-mobile.png", output)),
    fullPage: true,
  });
  await page.getByRole("button", { name: "新建对话" }).click();
  await page.getByText("可以开始", { exact: true }).waitFor();
  assert.equal(await page.locator("article").count(), 0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "首页", exact: true }).click();
  await page.getByRole("button", { name: "进入便利店" }).click();
  await page.getByRole("heading", { name: "雨夜便利店" }).waitFor();
  await page.getByRole("button", { name: "开始结账" }).click();
  await page.getByRole("log").getByText("你好，这些一起结账吗？", { exact: true }).waitFor();
  await page.getByRole("button", { name: "填入参考回应" }).click();
  assert((await page.locator("#practice-reply").inputValue()).trim());
  await answer(page, "一起结账。");
  await page.getByRole("button", { name: "查看付款提示" }).click();
  await page.getByRole("button", { name: "这里有点难，标记一下" }).click();
  await page.getByText("✓ 已标记，回顾时可以重练这个环节", { exact: true }).waitFor();
  await page.getByRole("button", { name: "从困难环节重练" }).click();
  await page.getByRole("log").getByText("好的，请问怎么付款？", { exact: true }).waitFor();
  await answer(page, "我用手机付款。");
  await page.getByText("好的，结账完成了。").waitFor();
  await page.getByRole("button", { name: "选择其他场景" }).click();

  const sceneList = page.getByRole("list", { name: "预演情境" });
  const sceneCards = sceneList.getByRole("button");
  const titles = await sceneCards.allTextContents();
  assert.equal(titles.length, 10);
  const imageUrls = new Set();
  for (const title of titles) {
    const entry = sceneList.getByRole("button", { name: title, exact: true });
    await entry.click();
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    imageUrls.add(await page.locator(".scene-stage img").evaluate(async (img) => {
      await img.decode();
      return img.currentSrc;
    }));
    await page.getByRole("button", { name: title === "雨夜便利店" ? "开始结账" : "开始预演" }).click();
    assert.equal(await page.getByRole("log").locator("li").count(), 1);
    await page.getByRole("button", { name: "← 场景列表" }).click();
    assert(await entry.evaluate((node) => node === document.activeElement));
  }
  assert.equal(imageUrls.size, 10);

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  phone.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  phone.on("pageerror", (error) => errors.push(error.message));
  await openHome(phone);
  await phone.locator(".home-card-rehearsal").tap();
  await phone.getByRole("heading", { name: "预演星球", exact: true }).waitFor();
  await phone.getByRole("button", { name: "日常场景", exact: true }).tap();
  await phone.getByRole("button", { name: "雨夜便利店" }).tap();
  await phone.getByRole("button", { name: "开始结账" }).tap();
  await phone.getByRole("log").getByText("你好，这些一起结账吗？", { exact: true }).waitFor();
  assert(await phone.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await phone.getByRole("navigation", { name: "手机底部导航" }).getByRole("button", { name: "预演" }).tap();
  await phone.getByRole("heading", { name: "预演星球", exact: true }).waitFor();
  await phone.close();

  await sceneCards.getByText("奶茶店取餐").click();
  await page.getByRole("heading", { name: "奶茶店取餐" }).waitFor();
  await page.getByRole("button", { name: "开始预演" }).click();
  await page.getByText("你好，请问你的取餐码是多少？").waitFor();
  await page.screenshot({ path: fileURLToPath(new URL("rehearsal-tea-shop.png", output)), fullPage: true });
  await answer(page, "我不知道在哪里看。");
  await page.getByText(/可以打开下单页面看看订单详情/).waitFor();
  assert.equal(await page.getByRole("log").locator(".practice-role").count(), 2);
  await page.getByRole("button", { name: "求助 / 看其他说法" }).click();
  await page.getByText("可以念出号码，也可以直接把取餐码给店员看。").waitFor();
  await page.getByRole("heading", { name: "场外蛋蛋", exact: true }).waitFor();
  await page.screenshot({ path: fileURLToPath(new URL("rehearsal-help.png", output)), fullPage: true });
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  assert.equal(await page.getByRole("button", { name: /取餐码是/ }).count(), 0);
  assert.equal(await page.locator("#practice-reply").count(), 0);
  await page.getByRole("button", { name: "继续预演" }).click();
  assert.equal(await page.getByRole("log").locator(".practice-role").count(), 2);
  await page.getByLabel("难度").selectOption("complex");
  await answer(page, "你好，取餐码是 026。");
  await page.getByText(/这杯还在制作/).waitFor();
  await answer(page, "我在这儿等一会儿。");
  await page.getByText(/需要袋子吗/).waitFor();
  await answer(page, "不用袋子，谢谢。");
  await page.getByText("好的，这是你的饮品。").waitFor();
  await page.getByRole("heading", { name: "预演已结束" }).waitFor();
  await page.getByText("4 次回应 · 1 次求助").waitFor();
  await page.getByRole("button", { name: "写下这次的感受" }).click();
  await page.getByLabel("有哪个环节还想再试一次？").fill("我想再试一次怎么问取餐码。");
  const takeaway = "我想核对一下取餐码，可以给你看屏幕吗？";
  await page.getByLabel("想带到现场的一句话").fill(takeaway);
  await page.getByRole("button", { name: "保存现实提示卡" }).click();
  await page.getByText("这次的提示卡已保存到现实陪伴。").waitFor();
  await page.getByRole("button", { name: "保存预演纪念卡" }).click();
  await page.getByText("预演纪念卡已保存到我的邮册。").waitFor();
  const saved = await page.request.get(baseUrl + "/api/practice/cards");
  assert(saved.ok());
  const cards = await saved.json();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].scene, "奶茶店取餐");
  const image = await page.request.get(baseUrl + "/api/practice/cards/" + cards[0].id + "/image");
  assert.equal(image.headers()["content-type"], "image/png");
  const png = await image.body();
  assert.equal(png.readUInt32BE(16), 720);
  assert.equal(png.readUInt32BE(20), 860);
  const other = await browser.newContext();
  const privateImage = await other.request.get(baseUrl + "/api/practice/cards/" + cards[0].id + "/image");
  assert.equal(privateImage.status(), 404);
  await other.close();
  const reopened = await page.context().newPage();
  await openHome(reopened);
  await reopened.locator(".home-card-support").click();
  await reopened.getByRole("heading", { name: "奶茶店取餐", exact: true }).waitFor();
  await reopened.getByText(takeaway, { exact: true }).waitFor();
  await reopened.getByRole("button", { name: "放大给对方看" }).click();
  await reopened.getByRole("dialog").getByText(takeaway, { exact: true }).waitFor();
  await reopened.getByRole("button", { name: "收起句卡" }).click();
  await reopened.getByRole("button", { name: "首页", exact: true }).click();
  await reopened.getByRole("button", { name: "我的邮册", exact: true }).click();
  await reopened.getByRole("img", { name: "奶茶店取餐预演纪念卡" }).waitFor();
  assert(await reopened.getByRole("img", { name: "奶茶店取餐预演纪念卡" })
    .evaluate(async img => { await img.decode(); return img.naturalWidth === 720; }));
  await reopened.close();
  await page.getByRole("button", { name: "跳过回顾" }).click();
  await page.getByRole("button", { name: "再练一次" }).click();
  assert.equal(await page.getByRole("log").count(), 0);
  await page.getByRole("button", { name: "开始预演" }).waitFor();
  await page.getByRole("button", { name: "← 场景列表" }).click();
  await page.getByRole("button", { name: "自定义预演" }).click();
  await page.getByLabel("你想练习什么？").fill("向老师请假");
  await page.getByLabel("你想和谁对话？").fill("老师");
  await page.getByRole("button", { name: "确认情境" }).click();
  await page.getByRole("button", { name: "开始预演" }).click();
  await page.getByLabel("回应老师").waitFor();
  await answer(page, "蛋蛋，我不知道应该怎么回答。");
  await page.getByRole("heading", { name: "场外蛋蛋", exact: true }).waitFor();
  await page.getByRole("button", { name: "继续预演" }).click();
  await answer(page, "今天先到这里吧。");
  await page.getByRole("heading", { name: "预演已结束" }).waitFor();
  assert.equal(await page.getByRole("log").locator("li").count(), 1);
  await page.getByRole("button", { name: "← 场景列表" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await sceneCards.getByText("公交出行询问").click();
  await page.getByRole("button", { name: "开始预演" }).click();
  await page.getByText("你好，请问你要到哪一站？").waitFor();
  assert(await noOverflow());
  await page.screenshot({ path: fileURLToPath(new URL("rehearsal-bus-mobile.png", output)), fullPage: true });
  assert.equal(turns.length, 4);
  const listening = await browser.newPage();
  listening.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  listening.on("pageerror", (error) => errors.push(error.message));
  await openHome(listening);
  const talk = async (text) => {
    await listening.locator("#message").fill(text);
    await listening.getByRole("button", { name: "发送", exact: true }).click();
    await listening.getByText("可以继续聊", { exact: true }).waitFor();
  };
  await talk("今天我买奶茶的时候不太顺心");
  await listening.getByText(/如果你想说/).waitFor();
  assert.equal(await listening.getByRole("button", { name: "我愿意预演" }).count(), 0);
  await talk("我去取奶茶时，不知道取餐码在哪里看。");
  await listening.getByLabel("刚才的情境").fill("我去取奶茶时，找不到订单页面。");
  await listening.getByRole("button", { name: "确认并看看两种说法" }).click();
  const invitation = listening.getByRole("complementary", { name: "预演邀请" });
  assert.equal(await invitation.getByRole("listitem").count(), 2);
  await invitation.getByRole("button", { name: "继续", exact: true }).click();
  await invitation.getByRole("button", { name: "我愿意预演" }).click();
  await listening.getByRole("heading", { name: "奶茶店取餐", exact: true }).waitFor();
  assert.equal(await listening.getByRole("log").count(), 0);
  await listening.close();
  assert.deepEqual(errors, []);
  console.log("Browser PASS (Mock chat, local rehearsal, PNG and practice tips), no console errors");
} finally {
  await browser.close();
}
