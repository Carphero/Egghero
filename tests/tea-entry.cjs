const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const url = process.env.EGGHERO_TEST_URL ?? "http://127.0.0.1:5182";

(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    const button = name => page.getByRole("button", { name, exact: true });
    const keyboard = button("切换到打字输入");
    const input = page.getByPlaceholder(/想对.*店员说什么/);
    const creates = [];
    const turns = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", req => {
      if (req.url().endsWith("/api/rehearsal/sessions")) creates.push(req.postDataJSON());
      if (req.url().endsWith("/turns")) turns.push(req.postDataJSON().action);
    });

    await page.goto(url + "/?preview=tea");
    await keyboard.waitFor();
    assert.deepEqual(creates, [{ scene: "tea-shop", difficulty: "direct", dynamic: true }]);

    await page.goto(url + "/?preview=rehearsal");
    await button("纸艺奶茶店").click();
    await page.getByRole("checkbox", { name: /AgentArts/ }).uncheck();
    await button("纯文字安静进入").click();
    // Unrelated validation errors should leave the door open for a manual retry.
    await page.route("**/api/rehearsal/sessions", route => route.fulfill({
      status: 422, json: { detail: [{ type: "extra_forbidden", loc: ["body", "difficulty"] }] },
    }), { times: 1 });
    await button("走进奶茶店").click();
    await page.getByText(/刚才没有收到回应/).waitFor();
    assert.equal(creates.length, 2);
    creates.length = 0;
    await button("走进奶茶店").click();
    await keyboard.click();
    await input.waitFor();
    assert.equal(creates[0].allow_model, false);
    const legacy = creates.length === 2;
    if (legacy) assert.deepEqual(creates[1], { scene: "tea-shop", difficulty: "direct", dynamic: false });
    else assert.equal(creates.length, 1);

    await input.fill("我要一杯珍珠奶茶");
    await button("发送").click();
    await button("核对订单").waitFor();
    if (await keyboard.isVisible()) await keyboard.click();
    await input.fill("蛋蛋，帮帮我！");
    await button("发送").click();
    await button("准备好了，继续").click();
    await button("核对订单").waitFor();
    assert.deepEqual(turns, legacy ? ["basic", "pause", "resume"] : ["text", "text", "resume"]);
    assert.deepEqual(errors, []);
    console.log("Tea entry, local order and help passed", url);
  } finally {
    await browser.close();
  }
})();
