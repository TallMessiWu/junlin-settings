# junlin-settings

我想在不同电脑上用差不多的 Pi，但不想把工作机的插件、账号和模型都改成个人电脑那一套。所以这里只放可以单独选的配置和补丁，不同步整个 `~/.pi`。

## 快速开始

| 想做什么 | 从哪里开始 |
| --- | --- |
| 新机器第一次配置 | [克隆仓库并选择模块](#新机器) |
| 已有机器同步最新设置 | [先拉取再检查差异](#已有机器) |
| 本机装了新插件，想记回仓库 | 在仓库里的 Pi 输入 `/skill:junlin-update-settings` |
| 更新 Pi 和插件 | 在任意目录的终端运行 `piup` |
| 查看补丁状态，不升级 | 在仓库根目录运行 `node audit.mjs` |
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

也可以直接把下面这段发给工作机上的 Agent，不必提前克隆：

```text
这是新机器。请先找到或克隆 https://github.com/TallMessiWu/junlin-settings，
阅读 README.md 和 PROMPT.md，检查 Pi、Node、插件、Skills 和已有配置。
先给我一份按需安装方案，等我确认再改。不要复制认证、强制降级或整份覆盖配置。
默认模型希望用 openai-codex/gpt-6.3-astra，未登录时提醒我自己完成授权。
优先配置 Codemode（非 only）、Long Context、CC Style 和适用的补丁。
安装用户级 piup，两个 junlin Skill 只保留在仓库。不要实际运行升级命令。
最后复核配置、补丁和加载情况，告诉我哪些需要 /reload 或新开会话。
```

### 已有机器

如果当前分支不是 `main`、有未提交修改或其他 Agent 正在操作，先停下来确认，别强行切分支或重置。确认在干净的 `main` 后再快进：

```sh
cd ~/Codes/junlin-settings
git status -sb
# 确认后继续
git pull --ff-only origin main
node check.mjs        # 对照插件和 Skills
node sync.mjs         # 只列出有差异的配置键
node audit.mjs        # 只检查补丁，退出码 2 表示需复核
pi
```

把下面这段发给本仓中的 Pi：

```text
这是已有环境，请按 README.md 和 PROMPT.md 将仓库偏好同步到这台机器。
先确认当前分支、工作区和远端版本。列出差异，区分缺失项、主动禁用的功能和工作机特例。
我确认后只合并选中的键。保留项目覆盖、其他登录、私人插件和无关设置。
新版 Pi 或插件如果已原生支持相关功能，请告诉我并跳过对应补丁。
不要运行 piup、降级、卸载或推送。完成后报告已验证和仍需我检查的项目。
```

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

## 平时就用这两个手动 Skill

两个 Skill 只放在本仓 `.agents/skills/`，不安装到全局。在本仓目录启动 Pi，确认信任本项目后调用；已在本仓打开的会话用 `/reload`。

| 场景 | 在 Pi 里输入 |
| --- | --- |
| 刚升级 Pi 或插件，判断哪些补丁仍需要、哪些可以退休 | `/skill:junlin-check-patches` |
| 新装了插件，想把选择记到仓库 | `/skill:junlin-update-settings 把刚装的插件列出来，先别改` |
| 某个插件不好用 | `/skill:junlin-update-settings 我想停用某插件，看看哪些配置和补丁受影响` |

第二个方向是**本机 → 仓库**。从仓库配置一台新机器仍然用 PROMPT.md。两个 Skill 都设了 `disable-model-invocation: true`，不进入默认的模型 Skill 清单；手动调用后才把指令放入对话。

可以直接复制到 Pi 输入框（不是 shell），例如：

```text
/skill:junlin-check-patches 先检查上游是否已实现这些功能，列出能退休的补丁，暂时不要改动。
```

```text
/skill:junlin-update-settings 对比本机最近的变化，确认哪些值得写回仓库，先不要提交推送。
```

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

只记一个命令。它先记录当前补丁，再运行 `pi update --all`，最后按包复核。不会替换 `pi`、修改 shell 配置、调用大模型或提交代码。普通 `pi update` 不会经过它。若只想检查，进仓库运行 `node audit.mjs`，不要运行 `piup`。

| 检查结果 | 怎么处理 |
| --- | --- |
| 文件 SHA-256 和行为都符合已打补丁状态 | 不写入 |
| 版本变了，但反向移除补丁可以还原 npm 原版，行为也符合 | 保留，不重复打 |
| 更新前已启用，更新后回到干净原版 | 在临时目录试打，检查行为，再反向验证能否无损还原；通过才恢复 |
| 上游原版通过全部或部分行为检查，或新版本 CHANGELOG 命中相关功能 | 提示可能已原生替代，先不写；CC 三个补丁是一个整体 |
| Pi 本体变了、压缩插件目标源码变了、缺少可信基准、原先未启用、冲突或测试失败 | 保留更新后的状态，提示复核，不自动移植 |

出现提示时，在本仓启动 Pi，输入 `/skill:junlin-check-patches`。退出码 2 表示需要复核；更新本身失败则保留原命令失败码，不重打。恢复按包处理，不能回滚 `pi update` 本身；有未记录的本地改动请先另存。

目前支持标准用户级 npm 目录，使用 Node.js 24+、Git、npm 和 tar。版本变化时优先按目标文件指纹判断；需要干净对照时只用 `npm pack --offline --ignore-scripts` 读取精确版本，不在真实目录解包。行为探针在权限受限的 Node 子进程中用模拟事件检查关键片段，不连接账号。它依赖可识别的源码结构，不等于完整 UI、网络或宿主兼容性测试。Pi 本体变化及行为相似但实现不同的情况需要人工判断，不自动删除补丁。

## 在新机器和已有机器之间同步

`inventory.json` 是参考清单，包含 16 个全局 Pi 包、一个本地扩展、19 个共享 Skills 和两个插件自带的 Skills。版本用于比较，不是让新机器全部锁版本。执行 `node check.mjs` 对照配置来源、标准安装路径和 Skill 文件是否存在，不会运行插件，也不会列出机器上其他包的私有地址。存在不等于已加载，最终还要用 `pi list` 和实际会话确认。

- 包按清单顺序选装，例如 `pi install npm:@juicesharp/rpiv-todo`。保留工作机特有的插件。两个 Git 来源是个人维护的原生项目，不是上游 fork。
- `titlebar-spinner.ts` 来自对应版本 Pi 的 examples/extensions，可选择复制到用户扩展目录。项目级插件另列，`projectOnly` 指项目中单独声明的包，可能与全局重复。微信、记忆和项目过滤规则不要整套装到全局。
- 共享 Skills 从列出的来源按需安装。已有插件提供的技能可链接到 `~/.agents/skills/<name>`，不要从旧电脑照抄软链接的绝对路径。Rex 用 `rex skill setup`；个人风格技能只记录名字，向我询问私有来源。插件自带的两个技能无需重复装。
- `config/AGENTS.md` 只有我的 Rex 术语偏好。若需要，手动合并到用户指令文件，不要替换目标机器的已有指令。

## 自己操作

需要 Node.js 和 Git。在这个目录下运行 `node sync.mjs` 只看差异，不改 Pi。默认目标是 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR` 指定。脚本不会安装插件。缺少 CC 时 `footer` 检查会报错，其他模块仍会列出。

```sh
node sync.mjs model                 # 预览默认 Provider 和模型
node sync.mjs --apply model         # 确认 Codex 已登录且模型可用后再执行
node sync.mjs style                 # 预览哪些键会变
node sync.mjs --apply style         # 只合并 CC Style 配置
node sync.mjs --apply footer        # 可选：重放三个补丁，顺序见下文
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

参考环境：Pi 1.10.0、CC Style 1.0.27、Pi Usage 0.71.3、OpenAI Long Context 0.8.0。不要为套补丁而降级。这里不存认证文件、聊天记录或整份 settings.json。

## 从 fork 切回原版

| 补丁 | npm 包 | 个人改动 |
| --- | --- | --- |
| `name` | [@pi-archimedes/session-name](https://github.com/archimedes-codes/pi-archimedes) 2.16.0 | 首条输入后台命名、识别展开的 Skill 和用户参数、退出时还原标题 |
| `todo` | [@juicesharp/rpiv-todo](https://github.com/juicesharp/rpiv-mono) 2.16.0 | 全屏向上滚动时隐藏任务浮层 |
| `compact` | [pi-codex-compaction](https://github.com/jvm/pi-mono) 0.3.1 | `/server-compaction now` 立即压缩、`next` 仅下一次合适请求触发。官方 OpenAI Responses 与 Codex OAuth 均接入手动入口，Codex now 仍需在目标账号验证 |

`node plugins.mjs` 默认只检查。比如只想要 Todo 的效果，安装 npm 原版后运行 `node plugins.mjs --apply todo`。补丁、基准和目标 SHA-256 在 `patches/plugins/`；许可在 `notices/`。若还配置了旧 fork，请先确认原分支已推送、无本地改动，检查项目中的禁用规则，验证 npm 版本和补丁可用后再卸载旧来源，恢复加载顺序和过滤。不要同时加载两份实现。

### 手动压缩

- `/server-compaction next`：不立即发请求。下一次符合条件的普通推理临时使用 1,000 token 阈值，之后恢复原设置。这不是强制服务端立即生成检查点。
- `/server-compaction now`：先等会话空闲，需要一个正常结束的助手回复。OpenAI 保持独立 `/responses/compact`；Codex 使用 Pi 的 Codex OAuth 和 SSE，提交一个 `compaction_trigger`，不跨账号或切换 Provider，不做付费重试。仅接受单个有效、已完成的检查点，保留有上限的最近用户文本。服务端拒绝、取消或结果不完整时不替换历史。
- Codex 的手动路径参考 [Codex Remote V2](https://github.com/openai/codex/blob/main/codex-rs/core/src/compact_remote_v2_attempt.rs)，不是公开 API 保证。离线测试复用了 Pi 的请求序列化及 SSE 解析，**没有证明特定订阅已开放这个能力**。切换 Provider 时建议新建会话，旧加密检查点不能跨路由复用。先保留两个登录。
- 安装或从旧版升级：先 `node plugins.mjs compact`，确认后 `node plugins.mjs --apply compact`，在目标 Pi 会话执行 `/reload`。原版按顺序应用 `compact.patch` 和 `compact-codex.patch`，已验证的旧补丁只应用第二段；其他修改会拒绝覆盖。
- 验证：`sh scripts/test-codex.sh` 使用本机 Pi 的公开模块、临时插件副本和模拟 HTTP；要求本地 npm 缓存有 0.3.1，或指定 `PIUP_ORIGINALS`。非托管安装可用 `PI_TEST_HOST` 指向含 Pi 的 node_modules 的父目录。检查新装/升级一致性、两条路由、一次性阈值、失败保护、用量和工具续接，不调用真实模型。

### 手动维护基准

首次安装走 `plugins.mjs`、`sync.mjs` 的严格版本检查。升级后用 `node audit.mjs` 判断当前状态；即使兼容新版已经通过，旧基线的安装脚本仍会拒绝未知版本，这是有意的。若要把兼容版本推广到新机器，先复核原生支持，再更新 diff、指纹和测试，不要只改版本号或哈希。

## CC Style 本地补丁

目标均为 `pi-cc-extensions/extensions/feature/shell/footer.ts`。安装包更新可能覆盖补丁。`node sync.mjs footer` 按 SHA-256 识别原版、已打前一或两个补丁、全部完成四种状态；其他版本或未知改动会停止。先在临时目录重放并逐步校验，通过才替换目标文件。想只用其中一项时请让 Agent 对照 diff 移植，不要强行跳过前置版本。

1. `01-live-average.patch`：生成时 `live`，整条指令 `agent_end` 后数值和标签切到 `avg`，不在工具调用间提前切换。保留 TTFT。
2. `02-colors.patch`：最近请求的 Cache 低于 80% 标红，0% 和无数据分开。速率青色，TTFT 灰色。ChatGPT 剩余额度 ≤20% 红、≤50% 黄、其余绿。保留微信等插件的标准前景色。
3. `03-context-tier.patch`：保留原来的窗口占比，旁边按 Pi 当前模型的 `cost.tiers[].inputTokensAbove` 提示 API 报价档位。不要用窗口大小、模型系列名或整个 Session 的累计 token 推算。

| 例子 | 含义 |
| --- | --- |
| 无附加标签 | 还没到预警线，或模型没有提供阶梯价表；后者不代表一定不涨价 |
| 黄色 `API →272k?` | 当前上下文估计已达到阈值的 90%，还没超过 |
| 黄色 `API >272k?` | 估计下一次可能过线，压缩、工具输出等都会影响实际输入 |
| 红色 `API >272k` | 同一模型上次有效请求的 `input + cacheRead + cacheWrite` 严格超过该档，不含输出；切模型或压缩后不沿用旧数据 |

这不是订阅扣费通知。上次输入和下次上下文估计是两件事，模型回报的用量也可能不完整。实际价格看渠道与合约：[OpenAI](https://developers.openai.com/api/docs/pricing/)、[Gemini](https://ai.google.dev/gemini-api/docs/pricing)、[Claude](https://platform.claude.com/docs/en/about-claude/pricing)。

本仓提交启用 Gitmoji 校验：`git config core.hooksPath .githooks`（需 Python 3）。验证：`node --test test.mjs piup.test.mjs`。完整离线回归需提供四个参考 npm 包解包后的目录 `PIUP_ORIGINALS/<包名>`（含 scope）和 `CC_ORIGINAL`（原版 CC 的 footer.ts 路径）。未提供时相关用例会跳过。可在有本地缓存时运行 `sh scripts/test-offline.sh`；不下载包、不执行安装脚本，测试用假的 pi 命令模拟升级。
