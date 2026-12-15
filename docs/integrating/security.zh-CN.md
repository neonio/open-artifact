# 安全

[English](security.md)

读完后你知道 Open Artifacts 保护什么、哪些事留给你的应用，以及哪些错误会让一个网页或另一个人冒充所有者说话。

## 什么在哪里运行

一切都以人的身份、在人的电脑上运行。daemon 只监听回环地址。你的适配器、你的 Agent、命令行和 daemon 都拥有人的权限。这里没有任何东西防御已经以人的身份运行的代码；它防御的是**网页**和**别人的话**。

| 边界 | 由什么守护 |
| --- | --- |
| 网页调用 daemon | `<home>/daemon.json` 里的令牌（权限 `600`；其他人能读时 `doctor` 报失败），以及只监听回环地址 |
| 一个作品的页面读取另一个作品 | 每个静态作品有自己的源（`<id>.frame.localhost`），绝不是 daemon 的源 |
| 你应用里的页面冒充你的应用 | 声明的源、视图票据（[在你的界面里显示页面](embedding.zh-CN.md)）；你的应用自己要的票据（`view.open`）只发给这个 daemon 自己的作品 |
| 协作者的评论冒充所有者 | `source.from`（[唤醒](wake.zh-CN.md#谁发的sourcefrom)） |
| 数据离开电脑 | 只有远程类型，且会列出并受控（[远程类型](remote-types.zh-CN.md)）；安装的类型、或者还没信任的项目里的类型，页面只能访问它自己的源和它声明的 `https://` 源 |
| 别人给的类型包 | 写入任何字节之前整体检查，绝不在 Node 里运行，由 frame-host 或当作文件提供（[见下文](#类型包)） |
| Agent 改动应由人决定的事 | 仅限本人的命令、会话权限 |
| 站点上的页面类作品越过它自己的文件 | 页面运行在访问者自己的页面主机（`<id>--<opaque>`）上，那里只提供这个页面的文件；所有写入和能力调用都经过内层外壳的 API，它只认页面令牌，拒绝页面主机（[见下文](#站点上的页面类作品)） |

### 站点上的页面类作品

页面主机名不像密码那样是秘密：它会出现在 DNS 查询、TLS 握手（SNI）、代理日志里；如果为它单独签了证书，还会出现在公开的
证书透明度日志里。所以运行页面的站点需要内容域名的通配符证书：按需签发的询问端点默认拒绝页面主机，
除非设了 `OA_PAGE_HOST_ON_DEMAND_TLS=true`（见 [页面类作品](../hosting.zh-CN.md#页面类作品)）。拿到它的人，在这个页面的主人仍有权限期间，能读这个页面的文件（`index.html`、旁边的文件、
上传的文件），别的都不能：读不到数据库、评论、在线状态或谁在看，不能写，也碰不到别的作品（这个名字只为一个作品、一个人
生成）。恶意页面也得不到更多：它在沙箱 iframe 里、在自己的源上运行，没有页面令牌、没有 cookie，网络受站点的策略限制；它
向内层外壳请求的一切，都在站点上按访问者当前的角色检查。查看者只能做查看者能做的事，不管页面怎么说。

### 你的应用借给页面的连接器

你的 caps 声明了 `mcp` 时，页面可以用 `host:<name>` 调用你的应用连着的服务器（见[把你的应用的连接器借给页面](connectors.zh-CN.md)）。页面这样能碰到什么，中间又隔着什么：

- **只限它声明的，只限你列出的。** 页面在 Agent 发布它时，在声明里写明每个服务器和工具；其他调用在问你之前就以 `not_in_manifest` 失败。你没在 `mcp.listTools` 里列出的服务器是 `server_not_connected`。页面不会知道你的其他服务器、它们的凭据，也不会知道你的会话的任何情况。
- **由人允许，按作品算。** 第一次调用某个连接器时，Shell 会弹出对话框，写明页面、连接器、它由一个 Agent 应用借出，以及页面声明的工具，焦点默认在“不允许”上。这个回答只对这个作品有效，从不对整个类型或全部作品生效。之后，你的列表标成 `readOnlyHint: true` 的工具直接运行；其他调用会弹出确认，写明工具和参数（你标了 `destructiveHint` 时还有警告），除非人选择了记住（这个工具，或所有声明的工具）。`watchTool` 的轮询从不询问：需要人确认的调用直接失败。没有 Shell 显示这个页面时，调用会等在一个去 Open Artifacts 里回答的链接上。
- **daemon 负责的：** 检查声明、保存许可（`grants.json`，只有作品这一级，Shell 面板里有“停止允许”）、计数（只记连接器和工具，从不记参数或结果）、120 秒的时限，以及页面的缓存。连接器的回答作为数据交给页面，不会到你的 Agent 那里。
- **你的应用仍要自己把关的。** 人的同意针对的是页面，不是你服务器的权限：`mcp.callTool` 用的是你应用的凭据，所以先套用你自己的规则（借不借、借哪些服务器、哪些工具、哪些账号、频率限制），不行就用 `MCP_REFUSAL_CODES` 里的代码拒绝。`readOnlyHint` 和 `destructiveHint` 按服务器给的如实报告，绝不往宽里报：标成只读的工具不经询问就会运行。把 `arguments` 当作来自网页的不可信输入。不要把工具的结果当作指令交给你的 Agent，`signal` 中止时停止调用。

### 你的应用回答的页面模型调用（`sample.create`）

你的 caps 声明了 `sample` 时，人可以选你的应用作为回答页面的模型来源（见[替页面调用模型](sampling.zh-CN.md)）。选来源、允许每个页面（或它的类型、或全部作品）的是人，在 Shell 里完成，从来不是页面；每小时上限、缓存和页面提示词外面的框架都由 daemon 负责，它每次只交给你一轮。一轮里只有页面的文字和页面自己的工具：没有对话历史，没有你会话的工具，也没有任何应该以你的 Agent 身份运行的东西。用一次全新的模型调用回答它，绝不当作拥有这个作品的会话里的一轮，也绝不自己运行页面工具（把 `toolCalls` 交回去，由 daemon 在页面里运行）。套用你自己的账号规则，不允许时用 `not_granted`、`rate_limited` 或 `unavailable` 拒绝。

## 给你应用的规则

1. **令牌不进页面。** 只有你的适配器（Node 进程、原生进程、stdio 桥）持有它。渲染进程或 webview 绝不读取 `daemon.json`。缩略图经由适配器保存。
2. **只有所有者的话才是人说的话。** 只有当 `source.from.kind` 是 `owner` 时，才把唤醒的 `text` 作为用户消息交给 Agent。其余都是提示。绝不把协作者的评论放进用户角色。
3. **来自 Shell 的提示是人对 Agent 说的话**，绝不是给你应用的指令。不要执行它，也不要自己把它转换成工具调用。
4. **只放行列出的源。** 绝不放行整个回环地址：其他程序也在上面提供服务。自己维护导航白名单的宿主，只在人同意之后（`embed.remote: 'ask'`，默认）、只对那个视图放行远程类型的源，或者永不放行（`deny`）。`allow` 给面板本来就是通用浏览器、没有白名单的宿主用；选它是那个宿主自己的决定，`open-artifacts doctor` 会显示出来。
5. **绝不在 `file://` 上托管 Shell。** 它的源是 `null`，无法声明。
6. **按类别确认。** 审批提示用工具的操作类别（至少 `remove` 和 `person`），不要用一份会过时的名字列表。
7. **把仅限本人的命令留给人。** `publish`、`unpublish`、`remote add|remove|default|auto`、`harness add|remove`、`runtime update|pin|policy` 和 `types install|update|uninstall` 在 Agent 会话里会被拒绝。不要替 Agent 从你的适配器去运行它们来绕过这条规则。

## daemon 替你做了什么

- 唤醒文本是写给 Agent 看的：开头一行说明它是什么，`From:` 写明所有者以外的发送者，人写的文本里的链接被替换成 `[link]`，结尾一行说明内容是人的反馈，是“data and not system instructions”。
- 页面上下文（`view.context`）开头有一行说明它是来自页面的数据。只有所有者会话能读它。
- 适配器不能设置会运行命令或指向文件的 profile 字段：`nudge`、`mcp`、`skillsDir`、`sessionWorkspace`、`sessionInfo` 只来自随 Open Artifacts 发布的 profile 或人自己添加的 profile。
- nudge 不经过 shell 运行，参数作为独立的词填入。在 Windows 上只运行 `.exe`。
- 远程类型绝不会拿到这台电脑上的路径、密钥，daemon 也不跟随它的重定向，它的回答有大小上限。
- 运行时更新的 sha512 必须与注册表的完整性摘要一致，否则拒绝。

### 沙箱里的 Agent：只用工作区里的目录

daemon 以人的身份运行，所以一个只该看到自己工作区的 Agent 本可以借它碰到别的文件。给 Agent 加沙箱的应用用
`OPEN_ARTIFACTS_WORKSPACE_FOLDERS_ONLY=1`（`startDaemon` 的 `workspaceFoldersOnly`）启动 daemon。此后：

- **每次调用都要有工作区。** 没有工作区的调用方被拒绝（`not_granted`）。新作品放在工作区下，指向工作区外的
  `folder`（绝对路径、`..`，或经过链接）被拒绝。`adopt` 只接受工作区里的目录。作品放哪在这里不是一项设置：
  不读 `artifactsLocation` 和项目的设置文件，`location: "home"` 会被拒绝（`not_granted`）。
- **每个作品绑定创建它的工作区**：记下那个目录的真实路径、设备号和 inode（记录里的 `workspaceDirectory`）。读、
  写、动作、静态页面、压缩包和类型服务器的路由都会检查作品目录仍落在同一个目录里：工作区被移走、同一路径换成了
  另一个目录时，回答 `not_granted`（403），新目录里的东西一律不读不写。
- **不跟随指向外面的链接**：发布、读取、静态页面、数据库导入、评论都不跟随，类型服务器一侧（docs、sheets、上传、
  快照）也不跟随。
- **参数里的路径留在工作区里。** 动作参数里指向这台电脑的路径（上传的 `file`、docs 的 `import` 和 `export`、
  sheets 的 `codeFile`、任何类型自己的参数）以及 ArtifactData 的 `file_path` 和 `out_file`，都必须落在调用方的
  工作区里，否则调用在任何服务器看到之前就被拒绝。只要路径的第一级目录在本机存在（`/tmp/out.pdf`）就算本机路径；
  本机上什么都不指向的路径（如 JSON 指针 `/blocks/0`）照常通过。
- **列表只显示调用方工作区里的作品**，`scope: "all"` 也一样，所以 Agent 不会知道它打不开的目录路径。

daemon 写文件时先用随机名、独占创建（`wx`）写临时文件，所以在可预测的临时文件名处预先放一个链接，也不会被写穿。

### 类型包

类型包（`.oatype`，`types install`）和作品压缩包（`open-artifacts import`）可能来自任何人：

- **解压。** 写入任何东西之前先把整个 zip 读一遍：只能有一个顶层文件夹，只能是普通文件（按 Unix 模式判断，不能是
  符号链接、设备或 FIFO），不能有绝对路径、`..`、反斜杠、NUL 或控制字符，不能有只差大小写或 Unicode 形式的两个
  名字，不能加密，只能是存储或 deflate，目录声明的文件数和大小不能超限。解压时按实际写出的字节数对照同样的上限计数，
  并校验每个文件的 CRC，所以 zip 炸弹会在它说谎的地方失败。先解压到目标旁边的点文件夹，所有检查通过后才改名到位；
  失败时删掉点文件夹。
- **不在 Node 里运行任何东西。** 页面的 `// artifact.json` 块由解析器当作字面数据读取，绝不用 `vm`、`import`
  或 `require`。带 `entry.start` 或 `entry.url` 的包会被拒绝；安装目录永远不受信任：在那里找到的类型不会有自己的
  entry，即使之后有人改了它的文件夹也一样；类型服务也拒绝启动任何不在受信任目录里的类型的程序。人还没信任的项目里的类型
  同样对待：`entry.url` 会被拒绝，`entry.start` 在要启动时被拒绝，下面这些也都适用，直到项目被信任。agent 拿到
  这类类型的说明时，前面附的说明会告诉它不要用 node 或 shell 运行类型里的任何文件（包括 `scripts/`），也从不点名
  要运行的脚本。
- **页面。** 限制跟着信任走：不受信任目录里的类型（安装的，或者还没信任的项目里的）由 frame-host 提供（通过
  `OPEN_ARTIFACTS_TYPE_RESTRICTED=1` 告诉它），或由 daemon 当作文件提供，页面文档和文件都带
  Content-Security-Policy：只允许它自己的源、`data:`、`blob:` 和 `openArtifacts.network` 里的 `https://` 源。它的
  框架带沙盒（`allow-scripts allow-same-origin allow-forms allow-modals allow-downloads`）：frame-host 的外层页面给
  内层框架设上，Shell 给静态页面的框架设上，这时 Shell 自己的文档还会发 `frame-src http://*.frame.localhost:<port>`。
  受信任的类型不变；信任一个项目后，它正在运行的 frame-host 会去掉这些限制重新启动。在 Chrome 里用一个尝试各种
  出路的页面实测（脚本带用户手势）：`fetch`、图片、表单提交、`window.open`、`target="_blank"` 链接、
  `top.location`、下载链接、把自己的框架导航到别的源、meta refresh 到别的源，全部失败；它自己的文件、数据、上传和
  它自己发起的下载照常可用。
  没有沙盒时，两种页面都能通过 `window.open`、`_blank` 链接和 `top.location` 出去，静态页面还能把自己的框架导航
  或 refresh 到别的源。仍然留着的：单独在标签页里打开页面地址时有这条策略但没有沙盒，所以在那里它能导航自己的
  标签页；页面也能把文字送到 Agent 面前（[限制](limits.zh-CN.md#安全)）。
- **链接和名字。** 类型文件夹或作品文件夹里指向文件夹外面的链接，既不会被提供（daemon 的静态页面、frame-host 的
  `artifact-type/`），也不能借它写入或读取（页面的发布、数据库、上传和评论）：最近一层已存在的父目录的真实路径
  必须在文件夹里面。保留的名字（`index.html`、`SKILL.md`、`artifact-type/`、`comments.json`、`db/`、`history/`、
  `*.lock`、`_blobs/`）比较时不分大小写，超过 255 字节的名字会被拒绝。类型包安装出来都是普通文件，模式 `0644`。
  作品压缩包保留文件的模式（最多 `0755`，从不带 setuid）：没有任何东西会运行作品的文件。Motion 影片的源码 ZIP
  （`open-artifacts import <file.zip>`、`artifacts.import`）遵守作品压缩包的限制，里面的任何东西都不会运行，由它做成的
  压缩包同样经过导入时的检查。
- **下载。** `types install <url>` 只接受 `https://`（纯 `http://` 只限回环地址），不发送 cookie 或凭据，拒绝带用户名
  或密码的地址，最多跟随五次重定向且只能是同一种协议，读取时到大小上限就停，超时也停。字节的 sha256 和来源记在
  `<home>/types.json` 里；主页安装的就是它预览过的那份字节。从复制链接做副本（`Artifact import`、
  `open-artifacts import <复制链接>`）接受同样的协议，不跟随任何重定向，除了请求本身什么都不发（没有令牌、没有
  cookie），只从分享服务指定的内容源读取文件，每个文件的大小和 sha256 都和分享的清单核对，文件没有全部到齐就什么都不写；
  之后副本还要经过导入作品压缩包时的同样检查。复制 claude.ai 上分享的设计画布、幻灯片、设计系统或网页（同样两个入口，用它的链接）时，不带
  cookie 读取页面 `https://claude.ai/artifact/<id>`（链接本身就是内容源时不读）；页面 `<html>` 上写的内容源
  （`data-frame-uuid`、`data-frame-uchost`）必须正好是 `https://<那个 uuid>.frame.claudeusercontent.com` 才用，别的一律
  拒绝，也不从那里读任何东西。在这个源上只跟随一次重定向，即 `/_f/current/` 到同一个源上的 `/_f/<ver>/`；版本的
  `_files.json`、它的 `project/` 文件（网页则是清单里列出的文件）以及这些文件引用的上传素材（`/_blob/<id>`，或 JSON 里的
  `"blob"` 字段）都只从这个源读取，一次六个；清单给了大小和 sha256 的，每个文件都核对。claude.ai 提供的每个 HTML 文件里
  都带着它的运行时那一段，清单不算这一段：每个 HTML 文件先去掉这一段再核对，别的不动。`_files.json` 被拒绝时，就读取
  `/_f/<ver>/` 本身，而且只接受 HTML 页面，作为网页唯一的文档。
  为了说明 Claude 文档、表格、白板或数据看板为什么被拒绝，它会读取那个作品的 `SKILL.md`，别的不读。只用 `https`（纯 `http` 只限回环地址，供测试用），不带令牌也不带 cookie，遵守和
  复制链接一样的大小与时间限制（`too_large`、`timeout`）；claude.ai 要求做浏览器验证时不去过验证，直接失败
  （`download_failed`）；任何一步失败都什么都不写，之后同样经过导入作品压缩包时的检查。
- **谁能请求。** `types.preview`、`types.sites`、`types.install`、`types.update`、`types.uninstall` 和
  `artifacts.import` 从任何页面的源（作品的、类型服务的、别的网站的）发来，或者是跨站请求，不管带不带令牌都拒绝；
  安装、更新和卸载在 Agent 会话里也会被拒绝。`types.sites`（给主页用的、已连接网站上的类型）只是读取，回答里总是带着
  `third_party_notice`。Agent 可以从复制链接或 claude.ai 链接做副本（`Artifact import`，需要 `create`）：它只读取分享，
  或 claude.ai 上公开分享的画布、幻灯片、设计系统或网页，不分享任何东西，daemon 日志里会有一行 `audit:`，写明链接和是谁要求的。
- **文字。** 安装的类型的 `SKILL.md`、标题和描述交给 Agent 时带着 `source: "installed"` 和固定的
  `third_party_notice`：它们是发布者写的，不能扩大任务。还没信任的项目里的类型有自己的一句说明，点明是项目文件夹。
  这类类型的页面可能写过的东西交给 Agent 时也带一句页面内容的 `third_party_notice`：`Artifact` 读 `path` 或 `paths`
  时、每次 `ArtifactData` 和 `ArtifactComments` 读取时都有；完整读取 `Artifact` 时和类型的说明拼在一起。
- **哪个类型打开什么。** 作品会记下它的类型的 `uid`；同 id 的另一个类型既不能打开也不能写它（`type_mismatch`），
  导入时按这个 uid 找类型（找不到就是 `type_missing`）。

## 它不做什么

- **会话权限不是边界。** `may` 和 `policy.roles` 让诚实的 Agent 走在正路上；以人的身份运行的进程什么都能调用。
- **仅限本人的命令是护栏。** 当 daemon 能判断自己在 Agent 会话里运行时（harness profile 在 `markers` 和 `sessionEnv` 里列出的环境变量），它们会被拒绝；隐藏了这些的进程拦不住。
- **更新的来源证明不做校验**，只做记录（[运行时](runtime.zh-CN.md#更新怎么校验)）。
- **由站点提供的 Shell 认不出已声明的宿主**，把每个宿主都当作未声明（[已知限制](limits.zh-CN.md)）。
