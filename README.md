# 蛋蛋 egghero 2.0

2.0 复用 FastAPI、陪伴聊天 Mock、预演规则和访客存储。首页使用原稿中的纸色、靛蓝蜡笔角色与场景插画。可直接挑选生活情境，也可抽一张练习签，先看对方的开场白。日常预演和预演星球都可把选好的表达保存到现实陪伴，点「放大给对方看」即可展示。预演星球默认采用插画视图，也可切换到原有沉浸地图。设置支持大字、高对比度、减少动态和可选语音输入。

## 本地启动

需要 Python 3.12、Node.js 24 和 pnpm 11。在项目根目录安装依赖。

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
pnpm --dir frontend install --frozen-lockfile --ignore-scripts
```

在两个终端分别运行，然后访问 [EggHero 2.0 本地预览](http://127.0.0.1:5182/)。后端端口为 8002。

```powershell
.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8002 --no-access-log
pnpm --dir frontend run dev
```

## 复用范围

| 功能 | 代码与行为 |
| --- | --- |
| 陪伴聊天 | `backend/app.py`、`backend/mock.py` 和 `frontend/src/api.ts` 提供流式回复；页面保留超时重试、继续聊天、结束和从确认情境进入预演。 |
| 反复预演 | `frontend/src/scenes.ts`、`frontend/src/rehearsal-state.ts` 提供十个场景、自定义情境、三档难度、多轮分支、求助、暂停和从困难环节重练。 |
| 预演星球 | 奶茶店和办事窗口支持文字、预设短句、可选语音、标记与按轮重练。开启智能理解需在服务端配置模型。详见 [预演突破执行方案](docs/workflows/rehearsal-breakthrough-codex.md)。 |
| 现实陪伴与邮册 | `backend/practice_records.py` 和 `frontend/src/practice-records.tsx` 负责保存现实提示卡、生成及下载 PNG 纪念卡。使用 SQLite 和访客 Cookie；旧版用户数据留在原项目。 |
| 日记、树洞及现实经历 | `backend/personal_records.py` 使用原访客 Cookie 将用户主动保存的文字和照片存入本机 SQLite。照片经浏览器转换为 JPEG；树洞历史使用相同的访客归属校验。 |
| AgentArts | `backend/agentarts.py`、`backend/adapter.py` 和 `backend/smoke.py` 提供接入与冒烟验证，`frontend/tools/rehearsal-node.mjs` 可从场景数据生成工作流节点代码。网站当前使用 Mock，真实发布态联调仍待验证。 |

AgentArts 运行配置和奶茶取餐联调用例见 [AgentArts 接入契约](docs/agentarts-contract.md)。

## 验证

```powershell
.venv\Scripts\python.exe -m unittest discover -s tests -v
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
```

浏览器回归使用本机 Edge 和 Playwright。前后端启动后，将 `PLAYWRIGHT_MODULE` 指向已安装的 Playwright 模块目录，再运行 `node tests/mock-browser.mjs`。测试会保存合成的练习记录和截图，日常使用时请用单独的测试数据目录。

全模块回归为 `node tests/egghero-ui.cjs`。测试服务可用 `EGGHERO_DATABASE` 指向独立 SQLite 文件，后端使用 8003 端口，前端以 `--mode qa --port 5184` 启动。字体对比见 [字体预览](http://127.0.0.1:5182/?preview=typography)。页面对照、素材与验收见 [UI 核对报告](docs/ui-audit.md)。
