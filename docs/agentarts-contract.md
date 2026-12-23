# AgentArts 低代码 API 接入契约

## 已核对的官方文档

- 工作流和单智能体使用已发布运行时的 `POST /runtimes/{runtime_name}/invocations`。工作流把开始节点配置的变量放在 `inputs`，单智能体示例直接提交 `query`。同一会话沿用 `x-hw-agentarts-session-id`，每次请求生成新的 `X-Request-Id`。本次适配 API Key 认证的 `Authorization: Bearer …`。正式接口参考也列出 OAuth 2.0 和 IAM，若团队实际配置使用这些方式，需先核对其运行时鉴权契约。 [工作流调用](https://support.huaweicloud.com/bestpractice-agentarts/agentarts_06_0022.html) · [单智能体调用](https://support.huaweicloud.com/bestpractice-agentarts/agentarts_06_0021.html) · [InvokeRuntime](https://support.huaweicloud.com/api-agentarts/InvokeRuntime.html)
- 工作流流式正文在 `data.text`，单智能体正文在 `content`。工作流 `node_wait` 和 `workflow_finished` 的 `waiting` 表示暂停，`end` 标记流终止。工作流成功和等待在文档中可使用相同数值状态，适配器按文本状态区分。正常完成要求显式成功事件并收到 `end`。文档示例允许等待场景以 `node_wait` 结束。 [响应事件](https://support.huaweicloud.com/api-agentarts/agentarts_07_0056.html)
- 文档描述的嵌套节点可携带 `parent_node_id`，且主工作流锁定已发布的子工作流版本。团队这条路径能否在发布态把子工作流的问答和输入转发给 Web，须实测。 [工作流节点](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0063.html) · [响应事件](https://support.huaweicloud.com/api-agentarts/agentarts_07_0056.html)
- 运行时认证与底层模型认证分别验收。平台试运行赠送的 token 无法用于该低代码发布 API。 `401` / `403` 或 API 鉴权失败映射为 `runtime_auth_failed`。典型模型错误（如 `AgentArts.103004`）映射为 `model_call_failed`，具体根因由团队核查模型 Key、服务和网络。 [接入常见问题](https://support.huaweicloud.com/bestpractice-agentarts/agentarts_06_0023.html)

## 本地契约和秘密管理

- FastAPI 的 Mock 接口为 `POST /api/sessions` 和 `POST /api/sessions/{id}/turns`。后者接收 `{"query":"…"}`，返回逐行 JSON。每条事件标记 `mode: "mock"`，事件类型为 `message_delta`、`message_complete`、`await_input`、`completed` 或 `error`。会话归属由 HTTP-only Cookie 检查，状态保存在单进程内存。
- 真实适配器将官方 SSE 转为同类应用事件。过滤推理片段、节点调试信息和工作流内部 LLM 流，暂按 `Message`、`QA`、`Questioner`、`Input` 节点及 `responseContent` 提取工作流正文。真实节点展示白名单、最终文本去重和异常形态均待验证。
- 环境变量样例仅含名称。实际密钥由团队通过后端进程环境注入。真实脚本只记录目标、步骤编号、状态和归一化错误码。场景文件仅放脱敏测试文本与预期值，可保存在已忽略的 `.local/`。适配器在请求超时或异常后立即返回错误，避免自动重发可能已执行的同一轮请求。

## 预演工作流的场景输入

- 「蛋蛋-情境预演-联调版」的启动输入使用开始节点的 `query`。从选景页接入时，第一次调用发送 `{"inputs":{"query":"场景：library"}}`，场景 ID 取自 `frontend/src/scenes.ts`。同一场景的后续请求沿用会话头，`query` 传用户这轮的回答。换场景或重来时生成新会话 ID。
- 控制台也可用场景中文全名或直接输入 ID。现有草稿用一个「读取场景剧本」节点，给两个通用问答节点提供台词。剧本节点的 Python 代码由 `node frontend/tools/rehearsal-node.mjs` 从场景列表生成。发布前用[五步用例](workflows/奶茶取餐联调用例.json)复查两个场景、两次问答等待、第一轮主动结束与跨会话隔离。
- 上述输入约定已在草稿试运行中核对，网站目前仍使用本地脚本。正式环境需实际核对等待、恢复和结束事件以及主流程第 27 号分支传入的情境。当前草稿仅接受十个演示场景，倾听流程中的自由描述还需映射或单独处理。

[官方开始节点文档](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0060.html) · [官方代码节点文档](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0067.html)

## 真实联调需要团队提供

| 负责方 | 所需信息 |
| --- | --- |
| AgentArts 资源负责人 | 贵阳一的工作流、单智能体和独立预演的已部署版本、运行时名称、完整 HTTPS 调用路径及各自认证方式。工作流需提供开始节点字段和字段类型。 |
| 凭据负责人 | 通过安全渠道注入 `AGENTARTS_WORKFLOW_URL` / `AGENTARTS_WORKFLOW_API_KEY`、`AGENTARTS_AGENT_URL` / `AGENTARTS_AGENT_API_KEY`、`AGENTARTS_REHEARSAL_URL` / `AGENTARTS_REHEARSAL_API_KEY`。 |
| 模型与费用负责人 | 已发布版本使用的模型及其 MaaS / 第三方鉴权有效性、测试范围和可用调用额度。需要验证模型拒绝时，提供现有且获批的失败样例目标。 |
| 工作流负责人 | 能稳定触发 QA 等待、分支 27 和退出的脱敏输入序列；等待节点 ID、子工作流父节点 ID、已确认情境传参值、每轮可断言的回复片段及实际部署关系。 |

## 运行最小验证

通过 [本地启动步骤](../README.md) 安装依赖后，从根目录运行以下命令。每个目标按团队提供的场景文件执行。

```powershell
.venv\Scripts\python.exe -m backend.smoke workflow .local/workflow.json --live
.venv\Scripts\python.exe -m backend.smoke agent .local/agent.json --live
.venv\Scripts\python.exe -m backend.smoke rehearsal .local/rehearsal.json --live
.venv\Scripts\python.exe -m backend.smoke workflow .local/invalid-key.json --live --invalid-key
```

以下为 JSON 结构示例，节点 ID、问答文本和变量由团队以实际已部署工作流为准。

```json
{
  "steps": [
    {
      "inputs": {"query": "我想练习在店里点单"},
      "outcome": "await_input",
      "expected_text": "你想先练习哪一步",
      "wait": {"id": "actual_qa_id", "node_type": "QA"}
    },
    {
      "inputs": {"query": "先练习怎么开口"},
      "outcome": "completed",
      "expected_text": "可以先说"
    }
  ]
}
```

| 验证 | 通过条件 |
| --- | --- |
| 会话连续性 | 同一场景默认沿用会话头。工作流要求下一次请求出现原等待节点的成功完成事件且执行 ID 一致。单智能体用脱敏标记验证同会话能复述首轮值，再用 `new_session: true` 和 `excludes_text` 验证独立会话。 |
| 问答暂停与恢复 | `await_input` 出现指定的 QA 节点及状态。恢复后收到预期交互或明确完成。缺执行 ID 时脚本报 `same_execution_unverified`。 |
| 流式消息 | SSE 可逐片解析，组装后的可见消息中 `expected_text` 在本轮只出现一次。 |
| 子工作流 | 用 `expected_node_input: {"id":"父节点实际ID","key":"query","value":"已确认的脱敏情境"}` 核对传参；用 `wait.parent_id` 核对子工作流等待与恢复均来自该父节点。独立预演用 `rehearsal` 目标另测。 |
| 鉴权和异常 | 已发布、含模型节点的路径实际响应预期内容。单步场景以 `"outcome":"error","error_code":"runtime_auth_failed"` 配合 `--invalid-key` 验证运行时拒绝。已批准的模型失败目标可断言 `model_call_failed`。脚本退出码为 0（场景匹配）、1（断言失败）、2（未发起调用）。 |

当前缺少真实配置和已批准测试范围。现阶段的协议样本均来自文档或本地构造。前端仍连接 Mock，真实模型、问答恢复和 27 号子工作流链路均待验收。
