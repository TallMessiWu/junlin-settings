# junlin-settings

我想在不同电脑上用差不多的 Pi，但不想把工作机的插件、账号和模型都改成个人电脑那一套。所以这里只放可以单独选的配置和补丁，不同步整个 `~/.pi`。

## 快速开始

| 想做什么 | 从哪里开始 |
| --- | --- |
| 新机器第一次配置 | [克隆仓库并选择模块](#新机器) |
| 已有机器同步最新设置 | [先拉取再检查差异](#已有机器) |
| 本机装了新插件，想记回仓库 | 在仓库里的 Pi 输入 `/skill:junlin-update-settings` |
| 更新 Pi 和插件 | 在任意目录的终端运行 `piup` |
| 查看补丁和宿主兼容性，不升级 | 在仓库根目录运行 `node audit.mjs` |
| 升级后提示人工复核 | 在仓库里的 Pi 输入 `/skill:junlin-check-patches` |

**三个方向别混淆：** `git pull` 只更新仓库文件，`node sync.mjs --apply 模块名` 才改这台机器的 Pi 设置，`piup` 更新的是 Pi 和插件。默认模型为 **`openai-codex/gpt-6.3-astra`**，不是同名的 `openai` 路由。项目已有的特殊配置优先保留。

### 新机器

先准备 Git、Node.js 24+、npm、tar 和 [Pi](https://pi.dev/)。Mac 和 WSL 各自在自己的终端操作。以下用 `~/Codes` 举例，Linux 上如果目录叫 `~/codes`，请用实际大小写。

```sh
mkdir -p ~/Codes
cd ~/Codes
git clone https://github.com/TallMessiWu/junlin-settings.git
cd junlin-settings
pi
```

没克隆时，也可以直接发给工作机上的 Agent：

```text
请找到或克隆 https://github.com/TallMessiWu/junlin-settings，按 PROMPT.md 给这台新机器做配置方案。
优先考虑默认模型、Codemode、Long Context、CC Style、适用的补丁和用户级 piup。等我确认再改，不运行升级。
```

### 已有机器

如果当前分支不是 `main`、有未提交修改或其他 Agent 正在操作，先停下来确认，别强行切分支或重置。确认在干净的 `main` 后再快进：

```sh
cd ~/Codes/junlin-settings
git status -sb
# 确认后继续
git pull --ff-only origin main
node check.mjs        # 对照插件和 Skills
node instructions.mjs # 检查共享指令软链接
node sync.mjs         # 只列出有差异的配置键
node audit.mjs        # 只读检查补丁和宿主兼容性，退出码 2 表示需复核
pi
```

在 Pi 里输入 `/skill:junlin-sync-settings 先列差异，保留工作机特例，等我确认再合并`。

### 不用 Agent，手动切换默认模型

以下命令在仓库根目录运行。若认证未就绪，在 Pi 中用 `/login openai-codex` 完成登录。确认列表中 **Provider 和模型名同时匹配** 后才写入：

```sh
pi auth check --provider openai-codex --no-refresh
pi --list-models gpt-6.3-astra
node sync.mjs model
node sync.mjs --apply model
node sync.mjs model
```

看到 `model 已一致` 表示用户配置已写好。新开 Pi 会话验证；恢复旧会话可能继续用原模型，可用 `/model` 切换。不要为此退出另一个账号。单用 Codex 查询额度不需要额外启用 OpenAI 的 companion 选项。

## 三个手动维护 Skill

只放在本仓 `.agents/skills/`，不安装到全局。在本仓目录启动 Pi，确认信任本项目后调用；新拉取的 Skill 可以用 `/reload` 发现。换过扩展或工具声明后，重启 Pi 并开新会话。

| 场景 | 在 Pi 里输入 |
| --- | --- |
| 仓库 → 本机，先看差异 | `/skill:junlin-sync-settings 只检查，不写入` |
| 仓库 → 本机，按需同步配置 | `/skill:junlin-sync-settings 完整同步，保留本机账号和模型` |
| 刚升级 Pi 或插件，判断哪些补丁仍需要、哪些可以退休 | `/skill:junlin-check-patches` |
| 新装了插件，想把选择记到仓库 | `/skill:junlin-update-settings 把刚装的插件列出来，先别改` |
| 某个插件不好用 | `/skill:junlin-update-settings 我想停用某插件，看看哪些配置和补丁受影响` |

`junlin-update-settings` 是**本机 → 仓库**，不要拿它部署。没开 Pi 时可以把 [PROMPT.md](PROMPT.md) 交给其他 Agent。三个维护 Skill 都设了 `disable-model-invocation: true`，不进入默认的模型 Skill 清单；手动调用后才把指令放入对话。

### 安装全局 piup

```sh
# 首次执行，在仓库根目录创建软链接，不覆盖已有命令
mkdir -p ~/.local/bin
ln -s "$PWD/piup.mjs" ~/.local/bin/piup
command -v piup
```

只有 `piup` 在任意终端目录可用。确保 `~/.local/bin` 在 PATH 中。命令通过软链接指向本仓，移动仓库后需重新链接。卸载时只删除该软链接。

### 终端更新

```sh
piup
```

从任意目录运行都只更新用户级 Pi 和插件。脚本先检查受管源码、扩展副本和用户级 Git 工作树，再调用 `pi update --all --no-approve`。项目配置只参与诊断，不加入更新计划。普通 `pi update` 不经过这里。`piup` 不拉取配置仓、不启用新模块、不覆盖 guidance，也不调用模型。

只检查用 `node audit.mjs`。它和 `piup` 都会检查用户级 Git 插件。Pi 更新时可能重置工作树、清理文件再运行 `npm install`。只有插件根目录有 `package.json` 时，检查才放行根目录下未跟踪（`??`）或被忽略（`!!`）的 `node_modules/` 及其内容和 `package-lock.json`。检查按路径和 Git 状态判断，无法区分手工放入的文件。不要在这些位置保存本地改动。

已跟踪文件的修改或删除（包括锁文件）、暂存改动、其他未跟踪或被忽略的文件、未推送提交都会触发退出码 2。符号链接也会拦截，唯一例外是 `node_modules/.bin/` 中指向同一 `node_modules/` 内普通文件的相对链接。请在插件目录运行 `git status --short --ignored` 核对，不要直接清理工作树。单独安装的 npm 包只检查清单和兼容性检查覆盖的文件，不保护包内的其他编辑。

| 检查结果 | 怎么处理 |
| --- | --- |
| 文件 SHA-256 和行为都符合已打补丁状态 | 不写入 |
| 版本变了，但反向移除补丁可以还原 npm 原版，行为也符合 | 保留，不重复打 |
| 更新前已启用，更新后回到干净原版 | 在临时目录试打，检查行为，再反向验证能否无损还原；通过才恢复 |
| 上游原版通过全部或部分行为检查，或新版本 CHANGELOG 命中相关功能 | 提示可能已原生替代，不重打整个模块 |
| Pi 本体变了、压缩插件目标源码变了、缺少可信基准、原先未启用、冲突或测试失败 | 保留更新后的状态，提示复核，不自动移植 |

`node audit.mjs` 和 `piup` 共用兼容性检查，核对 Pi 宿主版本和三组受管补丁（`name`、`compact`、`footer`）。`piup` 会比较升级前后，遇到未验证的新版本或冲突会停下来提示人工复核。

升级失败会返回官方退出码，当次不重打。升级开始前，脚本在用户级 Pi 根目录用 0600 权限保存 `.junlin-piup.json`，只记版本、包名、补丁状态、校验摘要和运行中的更新进程号。不要提交或跨机复制。中断后再次运行 `piup`，这次只复核和恢复，不再次更新，也不会回滚官方安装。已恢复的文件不会重复写入。

退出码 2 表示需复核。在仓库里运行 `/skill:junlin-check-patches`，附上提示里的模块名。未解决的已启用补丁会继续保留在恢复记录里。修复并验证后，下一次 `piup` 先核销记录。确认要放弃恢复或退休补丁时，先核对所有待处理模块，确认没有更新进程，再将记录移到本机安全位置。不要靠删除记录绕过冲突。

目前支持标准用户级 npm 目录，使用 Node.js 24+、Git、npm 和 tar。版本变化时优先按目标文件指纹判断；需要干净对照时只用 `npm pack --offline --ignore-scripts` 读取精确版本，不在真实目录解包。行为探针在权限受限的 Node 子进程中用模拟事件检查关键片段，不连接账号。它依赖可识别的源码结构，不等于完整 UI、网络或宿主兼容性测试。Pi 本体变化及行为相似但实现不同的情况需要人工判断，不自动删除补丁。

## 在新机器和已有机器之间同步

插件、扩展和 Skills 以 [inventory.json](inventory.json) 为准。版本用于比较，不是让新机器全部锁版本。执行 `node check.mjs` 对照配置来源、标准安装路径和 Skill 文件是否存在，不会运行插件，也不会列出机器上其他包的私有地址。存在不等于已加载，最终还要用 `pi list` 和实际会话确认。

- 包按清单顺序选装，例如 `pi install npm:pi-web-access`。保留工作机特有的插件。两个 Git 来源是个人维护的原生项目，不是上游 fork。
- `titlebar-spinner.ts` 来自对应版本 Pi 的 examples/extensions，可选择复制到用户扩展目录。项目级插件另列，`projectOnly` 指项目中单独声明的包，可能与全局重复。微信、记忆和项目过滤规则不要整套装到全局。
- 共享 Skills 从列出的来源按需安装。已有插件提供的技能可链接到 `~/.agents/skills/<name>`，不要从旧电脑照抄软链接的绝对路径。Rex 用 `rex skill setup`；个人风格技能只记录名字，向我询问私有来源。插件自带的技能无需重复装。

### 共享用户指令

每台机器只维护自己的 `~/.agents/AGENTS.md`。新机器和已有机器都先运行 `node instructions.mjs`，按 PATH 检查已安装的 Pi 和 Codex。确认后运行 `node instructions.mjs --apply`，再预览一次；只选一个时两次都追加 `pi` 或 `codex`。

- Pi 的 `~/.pi/agent/AGENTS.md` 和 Codex 的 `~/.codex/AGENTS.md` 指向共享文件，分别尊重 `PI_CODING_AGENT_DIR` 和 `CODEX_HOME`。不修改项目指令。其他工具先核实入口，不猜路径。
- 共享文件缺失时才用空模板 `config/AGENTS.md` 初始化，不预设全局指令。已有独立文件、错误或失效链接时先停下，在本机比较、备份并确认合并方式，不直接替换。不要把私人指令写回仓库。
- 回退时只删除本次创建且仍指向共享文件的链接，保留共享文件。新开会话核对指令是否生效。

## 自己操作

需要 Node.js 和 Git。在这个目录下运行 `node sync.mjs` 只看差异，不改 Pi。默认目标是 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR` 指定。`PI_CODING_AGENT_DIR` 中的字面量 `~/` 按当前用户主目录展开。脚本不会安装插件。缺少插件时相应模块检查会报错，其他模块仍会列出。

```sh
node sync.mjs model                 # 预览默认 Provider 和模型
node sync.mjs --apply model         # 确认 Codex 已登录且模型可用后再执行
node sync.mjs style                 # 预览哪些键会变
node sync.mjs --apply style         # 只合并 CC Style 配置
node sync.mjs --apply footer        # 可选：应用底栏补丁，行为见下文
```

一次只写一个模块。JSON 按顶层键合并，**同名键会替换，包含整个数组**。比如工作机有自己的 Footer 排列，可以不执行 `--apply style`，让 Agent 只合并你想要的键。脚本只支持标准 JSON，拒绝写入符号链接。先让 Pi 完成正在运行的任务，改完 `/reload`，必要时重启。

| 模块 | 内容 | 前提 |
| --- | --- | --- |
| `codemode` | 在默认工具旁启用 Codemode，不强制仅用它 | Pi 支持内置 Codemode，已有禁用或 only 策略时人工处理 |
| `theme` | `cc-light/cc-dark` | 已安装 CC Style |
| `model` | 全局默认 `openai-codex/gpt-6.3-astra`，不改思考强度、项目覆盖或登录 | 先用 `pi auth check --provider openai-codex --no-refresh` 和 `pi --list-models gpt-6.3-astra` 核实 |
| `style` | `config/pi-cc-extensions.json`，含 Diff、折叠、双行 Footer、Nerd Font | 已安装 CC Style |
| `footer` | 下列源码补丁 | 标准 npm 布局，`pi-cc-extensions@1.0.27` |
| `long` | `autoEnable: true`，不修改现有子代理策略 | `pi-openai-long-context`，确认渠道支持长上下文 |
| `usage` | 启用 Codex 辅助查询 ChatGPT 套餐额度 | `@narumitw/pi-usage`，用户确认两个登录为同一账号和 workspace 后才可运行 `CONFIRM_SAME_WORKSPACE=yes node sync.mjs --apply usage` |

参考环境：Pi 1.11.0、CC Style 1.0.27、Pi Usage 0.71.3、OpenAI Long Context 0.8.0。不要为套补丁而降级。这里不存认证文件、聊天记录或整份 settings.json。

## 从 fork 切回原版

| 补丁 | npm 包 | 个人改动 |
| --- | --- | --- |
| `name` | [@pi-archimedes/session-name](https://github.com/archimedes-codes/pi-archimedes) 2.16.0 | 首条输入后台命名、识别展开的 Skill 和用户参数、退出时还原标题 |
| `compact` | [pi-codex-compaction](https://github.com/jvm/pi-mono) 0.3.2 | `/server-compaction now` 立即压缩、`next` 仅下一次合适请求触发。官方 OpenAI Responses 与 Codex OAuth 均接入手动入口，Codex now 仍需在目标账号验证 |

`node plugins.mjs` 默认只检查。比如想要自动命名补丁，安装 npm 原版后运行 `node plugins.mjs --apply name`。基准版本在 `inventory.json`，原版和目标 SHA-256 在 `patches/manifest.json`，每个模块只有一份 `patches/<模块名>.patch`；许可在 `notices/`。若还配置了旧 fork，请先确认原分支已推送、无本地改动，检查项目中的禁用规则，验证 npm 版本和补丁可用后再卸载旧来源，恢复加载顺序和过滤。不要同时加载两份实现。

### 手动压缩

- `/server-compaction next`：不立即发请求。下一次符合条件的普通推理临时使用 1,000 token 阈值，之后恢复原设置。这不是强制服务端立即生成检查点。
- `/server-compaction now`：先等会话空闲，需要一个正常结束的助手回复。两条路由都复用本次校验过的凭据，提交结果前再核对身份。OpenAI 保持独立 `/responses/compact`；Codex 使用 Pi 的 Codex OAuth 和 SSE，提交一个 `compaction_trigger`，不跨账号或切换 Provider，不做付费重试。仅接受单个有效、已完成的检查点，保留有上限的最近用户文本。服务端拒绝、取消或结果不完整时不替换历史。
- Codex 的手动路径参考 [Codex Remote V2](https://github.com/openai/codex/blob/main/codex-rs/core/src/compact_remote_v2_attempt.rs)，不是公开 API 保证。离线测试复用了 Pi 的请求序列化及 SSE 解析，**没有证明特定订阅已开放这个能力**。切换 Provider 时建议新建会话，旧加密检查点不能跨路由复用。先保留两个登录。
- 安装或从旧版升级：先 `node plugins.mjs compact`，确认后 `node plugins.mjs --apply compact`，在目标 Pi 会话执行 `/reload`。即时压缩、Codex 和阈值查询都在 `patches/compact.patch` 中。
- 验证：`sh scripts/test-codex.sh` 使用本机 Pi 的公开模块、临时插件副本和模拟 HTTP；要求本地 npm 缓存有 0.3.2，或指定 `PIUP_ORIGINALS`。非托管安装可用 `PI_TEST_HOST` 指向含 Pi 的 node_modules 的父目录。检查重复安装一致性、两条路由、一次性阈值、失败保护、用量和工具续接，不调用真实模型。

### 手动维护基准

首次启用仍需点名并匹配已验证版本。`plugins.mjs` 和 `sync.mjs footer` 与升级共用试打、行为检查和写入逻辑。遇到已识别的旧 Footer 或 Compact，先从 npm 离线缓存取回指纹一致的原版，再应用当前 diff。缺少可信原版就停止。

升级后用 `node audit.mjs` 查看结果。向新机器推广时，先确认上游还缺哪些行为，再从干净发布包生成差异，更新基准和测试。在第二份干净副本验证后再同步，不能只改版本号。

## CC Style 本地补丁

`patches/footer.patch` 修改 `pi-cc-extensions/extensions/feature/shell/footer.ts`。先运行 `node sync.mjs footer` 预览。

- 生成时显示 `live`，整条指令结束后数值和标签切到 `avg`，工具调用之间不提前切换。保留 TTFT。
- 最近请求的 Cache 低于 80% 标红，区分 0% 和无数据。速率青色，TTFT 灰色。ChatGPT 剩余额度 ≤20% 红、≤50% 黄、其余绿。保留微信等插件的标准前景色。
- 只给实心进度条上色。百分比和分母仍按 `footerContextLimit` 显示。
- 会话结束时释放底栏，晚到的重绘和定时器不再查询旧 Pi 实例。提供 `FUSION_PI_FIXTURE` 和 `PIUP_ORIGINALS` 后用 `node --test footer-lifecycle.test.mjs` 验证。

黄色表示到达模型最低有效 API 分档的 90%，严格超过才变橙色。同一模型最近一次有效输入（含读写缓存，不含输出）超过分档也显示橙色。红色优先：按最早生效的自动压缩阈值，达到 85% 就变红。模型没有分档时，达到压缩阈值的 75% 先变黄。没有自动压缩时，窗口用到 90% 变红。

配套的 `patches/compact.patch` 通过 Pi 事件返回常规阈值，能区分失败暂停、当前请求被跳过和一次性的 `next`。不装这个补丁时，如果 Pi 注册了 `server-compaction` 命令，底栏按 0.3.2 的路由、启动参数和当前分支设置估算，无法判断内部暂停或单次请求兼容性。没有插件时只看 Pi 本地设置。大段工具输出可能直接跨过预警线。

这不是订阅扣费通知。上次输入和下次上下文估计是两件事，模型回报的用量也可能不完整。实际价格看渠道与合约：[OpenAI](https://developers.openai.com/api/docs/pricing/)、[Gemini](https://ai.google.dev/gemini-api/docs/pricing)、[Claude](https://platform.claude.com/docs/en/about-claude/pricing)。

## 离线验证与提交

本仓提交启用 Gitmoji 校验：`git config core.hooksPath .githooks`（需 Python 3）。验证：`node --test test.mjs *.test.mjs`。完整离线回归需提供三个参考 npm 包解包后的目录 `PIUP_ORIGINALS/<包名>`（含 scope）和 `CC_ORIGINAL`（原版 CC 的 footer.ts 路径）。未提供时相关用例会跳过。可在有本地缓存时运行 `sh scripts/test-offline.sh`；不下载包、不执行安装脚本，测试用假的 pi 命令模拟升级。
