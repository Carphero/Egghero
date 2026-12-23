const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const url = process.env.EGGHERO_TEST_URL ?? "http://127.0.0.1:5184";

(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    await context.addInitScript(() => {
      window.SpeechRecognition = class {
        start() { this.onstart(); }
        stop() {
          this.onresult({ results: [[{ transcript: "我想要一杯奶茶" }]] });
          this.onend();
        }
        abort() {}
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const button = name => page.getByRole("button", { name, exact: true });
    const fits = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(url);
    await button("抽一张练习签").click();
    const drawn = page.getByRole("dialog").getByRole("heading", { level: 3 });
    const first = await drawn.innerText();
    await button("换一张").click();
    assert.notEqual(await drawn.innerText(), first);
    await button("练这一张").click();
    await page.getByRole("heading", { name: "确认情境与角色" }).waitFor();
    await button("‹ 返回首页").click();
    await button("进入便利店").click();
    await button("开始结账").click();
    await button("暂停").click();
    await button("‹ 返回首页").click();
    await page.getByRole("button", { name: /继续练习 · 便利店购物/ }).click();
    await page.getByRole("heading", { name: "场外蛋蛋 · 已暂停" }).waitFor();
    await button("继续预演").click();
    await page.getByRole("log").getByText("你好，这些一起结账吗？").waitFor();
    await button("设置").click();
    for (const setting of ["放大文字", "增强对比度", "减少动态效果", "显示语音输入入口"]) {
      await page.getByRole("checkbox", { name: new RegExp(setting) }).check();
    }
    await page.reload();
    await button("设置").click();
    assert(await page.getByRole("checkbox", { name: /显示语音输入入口/ }).isChecked());
    assert(await page.locator("html").evaluate(el => el.classList.contains("large-text") && el.classList.contains("strong-contrast")));
    for (const [width, height] of [[320,740], [844,390], [1440,900]]) {
      await page.setViewportSize({ width, height });
      await fits();
    }
    await button("蛋蛋首页").click();
    await page.locator(".home-card-rehearsal").click();
    await button("奶茶店").click();
    await button("用语音进入").click();
    await button("推开店门").click();
    const mic = button("按住说话");
    await mic.focus();
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    const transcript = page.getByRole("textbox", { name: "给店员的消息" });
    assert.equal(await transcript.inputValue(), "我想要一杯奶茶");
    await transcript.fill("我想要一杯珍珠奶茶");
    await button("发送").click();
    await button("本次对话").click();
    await page.locator(".planet-log").getByText("我想要一杯珍珠奶茶", { exact: true }).waitFor();
    assert.equal(await page.locator(".planet-log").getByText("我想要一杯奶茶", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS: scene draw, resume, preferences, layouts and transcript confirmation");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
