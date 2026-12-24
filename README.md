# 钉钉智答（dsh-plugin-dingtalk-zhida）

一个 DeepSeek Harness（DSH）插件：实时接收钉钉**私信**与**群 @ 我**的消息，由一个绑定工作区的**只读 headless agent** 先读代码/文档再起草回复，按置信度阈值与发送名单决定自动发送或等你确认。

```
消息进来 → 机器人过滤 → 轻量分类（闲聊/范围外不起草）→ 读工作区起草 → 出站护栏 → 白名单/阈值判定 → 发送或转人工
```

## 功能特性

- **实时接收**：`dws event consume` 长连接订阅私信与群 @，断线自动退避重连；事件总线卡死有看门狗（只认 `[event] ready`，超 30 秒杀进程重启）。
- **读工作区起草**：回复不是凭空生成的——spawn `dsh --profile headless` 子进程，`cwd` 为绑定的工作区，`DSH_PERMISSION_MODE=read-only`，模型用 read/grep/glob 实际查代码，也会调 `mcp__dingtalk_*` 查钉钉文档、听记、表格。
- **轻量分类**：每条消息先做 1–2 秒的三分类（business / chat / off-topic，进程内直调），寒暄与范围外话题不起草、不占队列；分类失败一律当 business，宁多花时间不漏回。
- **机器人 / 应用号过滤**：三层同步判定（senderType / robotCode / 服务号卡片）+ 异步补查（事件不带类型时查一次会话历史），应用号消息只记录、不生成、不弹框；会话级缓存 10 分钟。
- **关键词路由多工作区**：可配「关键词 → 工作区」规则（按顺序第一条命中生效），一条消息里提到 `os` 就读海外仓、提到 `合同` 就读默认仓；未命中回退默认工作区；headless 会话按工作区隔离。
- **自动发送白名单**：默认所有建议都等你确认；名单内的人 + 置信度达标才自动发。可切换「全局阈值模式」（所有发送人达标即发）。
- **不回复名单**：名单里的发送人连生成都不做（省 30–180 秒），与「勿扰名单」（只拦自动发送、仍生成）语义不同、并存。
- **出站护栏**：发送前统一清洗——去代码围栏、抹文件路径/内网 IP/内网 URL、`blockedWords` 替换，命中留痕可审计；公网 URL 原样保留。
- **Markdown 富文本**：`chat message send --content` 发出 `msgType=markdown`，钉钉渲染标题/列表/加粗；所有出站消息带钉钉原生「通过 AI 发送」角标。
- **bus 卡死看门狗**、**dws 自动检测/安装/更新**、**loopback 浏览器授权**、**图片消息缩略**、**上下文滑动窗口**（每来源独立，2–20 条可调）等继承自 [dsh-plugin-dingtalk-bridge](https://github.com/gcggcg/dsh-plugin-dingtalk-bridge)。

## 安装

```bash
dsh plugin --profile web add dsh-plugin-dingtalk-zhida
# 刚发布 24 小时内的版本不会被默认解析，自测请带版本号：
dsh plugin --profile web add dsh-plugin-dingtalk-zhida@2.0.0
```

重启 DSH → 设置 → 插件 → 钉钉智答 启用。

## 前置要求

- DSH `>= 0.3.0-rc.4`
- [dws（DingTalk Workspace CLI）](https://www.npmjs.com/package/dingtalk-workspace-cli)：插件可自动检测并一键安装
- 钉钉扫码授权（loopback，无需授权码）

## 快速上手

1. **绑定工作区**：设置里选一个 DSH 工作区（必选——没绑定时所有生成会直接标 failed）。
2. **调阈值**：置信度 40%–100%，默认 75%。
3. **建自动发送名单**：搜索选人（存 openDingTalkId，改名/同名不误伤），名单内 + 达标才自动发。
4. 建议先开 `dryRun` 演练一轮。

## 与 dsh-plugin-dingtalk-bridge 的关系

以 [dsh-plugin-dingtalk-bridge](https://github.com/gcggcg/dsh-plugin-dingtalk-bridge) 为底座（授权、监听、收件箱、dws 管理等 UI 与基础设施全部继承），叠加了「读工作区起草」的生成链路：bridge 的建议由进程内模型直接生成（快，看不到工作区），本插件交给绑定工作区的只读 headless agent（准，30–180 秒），并新增分类闸门、三张名单、出站护栏、多工作区路由。

## 已知限制

- 生成走 headless 子进程，每条 30–180 秒，不适合秒回场景。
- headless 通道图片不送入模型（缩略图照常显示，会注明未读取）。
- 机器人异步补查只看会话最近 3 条，新会话里不带类型的应用号可能漏拦。

## 测试

```bash
npm test
```

## License

MIT
