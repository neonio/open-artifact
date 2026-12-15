# 已知限制

[English](limits.md)

读完后你知道哪些还不能用、哪些没有测试过，以及在此期间怎么办。每一条都写明它在哪里出现。

## 页面

| 限制 | 在此期间 |
| --- | --- |
| 由站点提供的 Shell（在站点地址上打开的已发布作品）读不到 daemon 声明的源，所以把每个宿主都当作未声明：`new_session` 的提示为空，`comment_summon` 的文本为空，没有 `open_external`、`saved_file` 和目的地。 | 嵌入本地视图地址（`viewUrl`），不要嵌入站点地址。 |
| 从 `file://` 加载的页面源是 `null`，无法声明。 | 用自定义协议提供你的界面，或改用顶层视图。 |
| `caps.switcher` 只隐藏标题菜单里的 Switch artifact 和 All artifacts。Duplicate 仍在同一个视图里打开副本，之后视图显示的是副本的位置和 `saved`。 | 留意 `onPlace` 的 `artifact`，它变了就当作视图换到了另一个作品。 |
| 新版本类型写过的作品在这台电脑上是只读的，页面的评论框也一样。 | 页面和工具的 `newer_release` 错误会告诉人去更新；Agent 的工具仍可回复评论。 |

## 示例

| 限制 | 在此期间 |
| --- | --- |
| `examples/harness-electron` 按 Electron 的 API 编写，但没有在 Electron 里运行过。它共用的模块通过 `examples/harness-node` 测试。 | 把它当作 webview 检查清单的参考，并测试你自己的应用。 |

## 运行时

| 限制 | 在此期间 |
| --- | --- |
| 更新的来源证明只做记录，不做校验。压缩包会按注册表的 sha512 摘要校验。 | 需要更多保证时用 `bundled`，随应用附带运行时。 |
| 给没有 Node 的应用用的单文件可执行程序还没有发布；每个应用要在每个平台上用官方 Node 25.5 或更高版本自己构建。 | 用 `node scripts/build.mjs --only sea` 构建，或要求电脑上装有 Node 22.18 或更高版本。 |
| 在 PowerShell 里，单文件可执行程序的 daemon 交给 Agent 的命令以带引号的程序路径开头，必须用 `&` 调用；daemon 的文本不会加它。 | 让 Agent 加上 `&`，或在别的 shell 里运行这条命令。 |
| 单文件可执行程序只在 macOS arm64 上构建和测试过。 | 依赖它之前，在你发布的每个平台上测试它。 |

## 唤醒

| 限制 | 在此期间 |
| --- | --- |
| 在 Windows 上 nudge 和 profile 的 `start` 只运行 `.exe`；`.cmd` 或 `.bat` 会被跳过并记录日志，因为 Node 只能通过 shell 运行它们。 | 让命令指向 `.exe`，或依靠收件箱和 hook。 |
| HTTP 轮询适配器收不到事件，也不能显示页面。 | 用 WebSocket 或 stdio 桥。 |
| 没有所有者的作品（由没带 caller 的调用创建，或用户在主页新建）的唤醒会一直留着，直到有会话拥有它。 | 始终传 caller；adopt 或写它的会话、或用户选的会话会收到。 |
| [MCP 事件](mcp-events.zh-CN.md)是 Beta，只在 MCP 修订版 `2026-07-28` 上有，而且 daemon 不发 webhook。 | 用轮询，或一直开着流；`initialize` 时代的客户端从工具结果、hook 或 `wait` 里拿反馈。 |

## 模型调用和连接器

| 限制 | 在此期间 |
| --- | --- |
| 通过 MCP sampling 回答的应用一次给出整段回答（没有流式），用量只记次数，除非客户端报了 token。这条路只用假的 MCP 客户端测过，没有用真实应用的客户端测过。 | 你的应用能做到的话，改由适配器回答 `sample.create`（[替页面调用模型](sampling.zh-CN.md)）。 |
| 命令行来源（profile 的 `generate`）不原生接受页面工具（daemon 把它们写进文字里描述），`codex-jsonl` 不流式；`isolation: "read-only"`（随附的 Cursor 和 Codex 条目）时，程序写的时候仍能读电脑上的文件，授权对话框会写明这一点；这样的来源一次只能允许给一个作品，只要还有别的来源能回答就不会默认选它。它出错时页面只收到错误码和固定的说明。每个随附条目都对照过真实命令行的一次运行记录；这些命令行以后的版本可能改变输出格式。 | 优先用适配器或 MCP sampling；`open-artifacts doctor --harness <name>` 会说你的应用走哪条路回答。 |
| Pi、OMP、DSH 和 Hermes 插件对 `sample.create` 的回答，是用 kit 的假 daemon 测的，应用自己的模型调用也是假的，没有接这些应用的真实模型测过。 | 依赖它之前，先在真实应用里跑一轮。 |
| 站点上的页面用不了连接器（`use("mcp")`）；`host:<name>` 服务器只通过 WebSocket 连接借出，轮询的适配器不会被问到。 | 用 WebSocket 或 stdio 桥连接；在站点上，页面要能在没有连接器时工作。 |
| Cloudflare 部署上站点的模型调用（访问者自己的密钥，保存在浏览器里、从浏览器调用）只有单元测试覆盖。 | 依赖它之前，先在你的站点上试一次调用。 |

## 检查

| 限制 | 在此期间 |
| --- | --- |
| 一致性检查（`doctor --session`）看不到需要人或真实浏览器的部分：这些部分给出 `n/a`。 | 自己在页面上点一遍（[测试](testing.zh-CN.md#一致性检查)）。 |
| `harness-compat` 端到端测试套件还不能对 kit 的早期版本运行：kit 还没有发布。 | 对着你支持的最旧 daemon 版本运行你的测试。 |

## DeepSeek Harness (DSH)

DSH 插件是 L3 接入。由于缺少 DSH 的 API，有三件事没有接上：一个回合创建的作品的卡片、人在页面上的选择作为上下文，以及 DSH 自己的工具写文件时的 `agent.wrote`。

页面发来的请求在 DSH 的对话里显示为人输入的原话，旁边是一个所选内容的标签
（[`userText` 和 `selectionSnapshot`](wake.zh-CN.md#用户打的字和选中的内容usertext-与-selectionsnapshot)）。DSH 的用户消息没有单独的显示文本：Agent 和对话框用的是同一段文字，也就是 daemon 写的那段。插件的浏览器部分改为从消息的 source 画卡片，所以没有加载它的 DSH 界面会显示那整段文字，连同框起来的选区。

## OpenCode

OpenCode 插件是 L3 接入，只支持 OpenCode 2（已用 2.5.1 测试）：OpenCode 1 的插件用的是另一套 API，也没有 `opencode plugin` 命令。页面在 OpenCode Desktop 的侧边浏览器里打开，经由插件给 Desktop 窗口的那部分（`./gui-experimental`，OpenCode 的实验性 API）：插件对 `host.open` 的回答，就是显示着该会话标签页的窗口给的回答，最多等 8 秒；Desktop 只为全局 `opencode.json` 里的插件运行这部分。OpenCode 的命令行和终端界面没有页面视图，所以在那里页面在电脑的浏览器里打开；没有 Desktop 窗口显示这个会话时也一样。侧边浏览器经由 Desktop 自己的服务器访问 daemon，所以 Desktop 连接的其他服务器上的会话也用电脑的浏览器。这部分是对着 OpenCode 的 API、用假的 Desktop 窗口测试的，没有在 OpenCode Desktop 里实际运行过。`open-artifacts agents` 只在 macOS 上找 OpenCode Desktop 自带的命令行，其他系统上运行 `PATH` 上的 `opencode`。

页面向模型提问时，由 OpenCode 的 `generate.text` 回答（[替页面调用模型](sampling.zh-CN.md)）：它只收一条用户消息、回答一段文字，不进任何会话。所以插件把这一轮的系统提示和各轮对话写进这一条消息，每段放在对应角色的标签里；它声明默认档（OpenCode 的默认模型）和 `inherit`（做出这个作品的会话所用的模型），不声明图片、原生工具和流式：页面的工具由 daemon 用文字描述，回答一次整段到达。OpenCode 在这里不收输出上限，所以这一轮的 `maxOutputTokens` 保证不了；它也不说回答为什么结束，所以被截断的回答也算答完（`stop: "end"`）；它也不返回 token 用量。

## 安全

会话权限和仅限本人的命令让诚实的 Agent 走在正路上；它们拦不住以人的身份运行的代码（[安全](security.zh-CN.md#它不做什么)）。

受限类型（安装的，或者还没信任的项目里的）的页面从自己的框架里到不了别的源，但它仍然能通过每个页面都有的途径把
文字送到 Agent 面前：发给 Agent 的评论（`comments.sendToAgent`）、发给 Agent 会话的消息
（`room.sendToAgentSession`、`/api/frame/agent`）和它建议的标题（`proposeTitle`）。这些交给 Agent 时都是页面的话，
不是人的话；Agent 从这种作品读回来的内容带着页面内容的 `third_party_notice`（[安全](security.zh-CN.md#类型包)）。
单独在标签页里打开页面地址时，有页面的策略，但没有框架的沙盒。
