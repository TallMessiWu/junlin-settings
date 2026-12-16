# junlin-settings

我想在不同电脑上用差不多的 Pi，但不想把工作机的插件、账号和模型都改成个人电脑那一套。所以这里只放可以单独选的配置和补丁，不同步整个 `~/.pi`。

## 快速开始

| 想做什么 | 从哪里开始 |
| --- | --- |
| 评估 Pi 上下文精简 | [第一阶段与缓存对照](context-acceptance.md)；实验性增量加载：[Fusion](fusion.md) · [Goal](goal.md) · [联合回归与证据边界](#增量工具联合回归) |
| 新机器第一次配置 | [克隆仓库并选择模块](#新机器) |
| 已有机器同步最新设置 | [先拉取再检查差异](#已有机器) |
| 本机装了新插件，想记回仓库 | 在仓库里的 Pi 输入 `/skill:junlin-update-settings` |
| 更新 Pi 和插件 | 在任意目录的终端运行 `piup` |
| 查看补丁、精简配置和扩展兼容性，不升级 | 在仓库根目录运行 `node audit.mjs` |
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
检查已安装的 Pi 和 Codex，把共享指令软链接列入初始化方案。
先给我一份按需安装方案，等我确认再改。不要复制认证、强制降级或整份覆盖配置。
默认模型希望用 openai-codex/gpt-6.3-astra，未登录时提醒我自己完成授权。
优先配置 Codemode（非 only）、Long Context、CC Style 和适用的补丁。
完整同步也包括 Agent、Workflow、Todo、Ask、Fusion、Goal。兼容性不明时先跳过并说明。
安装用户级 piup，三个 junlin Skill 只保留在仓库。不要实际运行升级命令。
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
node instructions.mjs # 检查共享指令软链接
node sync.mjs         # 只列出有差异的配置键
node audit.mjs        # 只读检查补丁和上下文优化，退出码 2 表示需复核
pi
```

把下面这段发给本仓中的 Pi：

```text
这是已有环境，请按 README.md 和 PROMPT.md 将仓库偏好同步到这台机器。
先确认当前分支、工作区和远端版本。列出差异，区分缺失项、主动禁用的功能和工作机特例。
检查 Pi 和 Codex 的共享指令软链接。我确认后只合并选中的键。保留项目覆盖、其他登录、私人插件和无关设置。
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

## 三个手动维护 Skill

只放在本仓 `.agents/skills/`，不安装到全局。在本仓目录启动 Pi，确认信任本项目后调用；新拉取的 Skill 可以用 `/reload` 发现。换过扩展或工具声明后，重启 Pi 并开新会话。

| 场景 | 在 Pi 里输入 |
| --- | --- |
| 仓库 → 本机，先看差异 | `/skill:junlin-sync-settings 只检查，不写入` |
| 仓库 → 本机，含六项上下文优化 | `/skill:junlin-sync-settings 完整同步，保留本机账号和模型` |
| 仓库 → 本机，只更新已有的两个包装扩展 | `/skill:junlin-sync-settings 只同步已启用的 Fusion 和 Goal` |
| 刚升级 Pi 或插件，判断哪些补丁仍需要、哪些可以退休 | `/skill:junlin-check-patches` |
| 新装了插件，想把选择记到仓库 | `/skill:junlin-update-settings 把刚装的插件列出来，先别改` |
| 某个插件不好用 | `/skill:junlin-update-settings 我想停用某插件，看看哪些配置和补丁受影响` |

`junlin-update-settings` 是**本机 → 仓库**，不要拿它部署。没开 Pi 时可以把 [PROMPT.md](PROMPT.md) 交给其他 Agent。三个维护 Skill 都设了 `disable-model-invocation: true`，不进入默认的模型 Skill 清单；手动调用后才把指令放入对话。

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

从任意目录运行都只更新用户级 Pi 和插件。脚本先检查受管源码、扩展副本和用户级 Git 工作树，再调用 `pi update --all --no-approve`。项目配置只参与诊断，不加入更新计划。普通 `pi update` 不经过这里。`piup` 不拉取配置仓、不启用新模块、不覆盖 guidance，也不调用模型。

只检查用 `node audit.mjs`。如果 `piup` 在更新前停止，先核对提示的文件和来源。Pi 可能重置 Git 插件，并清掉未跟踪和被忽略的文件，所以本地提交、锁文件和依赖目录也可能需要复核。不要直接清理工作树。npm 检查限于清单和兼容性检查覆盖的文件，不保护任意包内的其他编辑。

| 检查结果 | 怎么处理 |
| --- | --- |
| 文件 SHA-256 和行为都符合已打补丁状态 | 不写入 |
| 版本变了，但反向移除补丁可以还原 npm 原版，行为也符合 | 保留，不重复打 |
| 更新前已启用，更新后回到干净原版 | 在临时目录试打，检查行为，再反向验证能否无损还原；通过才恢复 |
| 上游原版通过全部或部分行为检查，或新版本 CHANGELOG 命中相关功能 | 提示可能已原生替代，不重打整个模块 |
| Pi 本体变了、压缩插件目标源码变了、缺少可信基准、原先未启用、冲突或测试失败 | 保留更新后的状态，提示复核，不自动移植 |

`node audit.mjs` 和 `piup` 共用兼容性检查。除了旧补丁，还核对 Agent / Workflow 原生选项、配套 Skill 和 read、Todo / Ask 指导字段与关键上游文件指纹、Fusion / Goal 的版本、过滤、持久入口顺序、部署副本及共享压缩保护。`piup` 会比较升级前后；未选的优化不会被自动启用。启用了包装入口时还会隔离运行仓库的合成请求回放，不加载用户插件。它能发现已知结构漂移，不能证明线上缓存命中，也不能代替版本升级后对上游行为的人工判断。

升级失败会返回官方退出码，当次不重打。升级开始前，脚本在用户级 Pi 根目录用 0600 权限保存 `.junlin-piup.json`，只记版本、包名、补丁状态、校验摘要和运行中的更新进程号。不要提交或跨机复制。中断后再次运行 `piup`，这次只复核和恢复，不再次更新，也不会回滚官方安装。已恢复的文件不会重复写入。

退出码 2 表示需复核。在仓库里运行 `/skill:junlin-check-patches`，附上提示里的模块名。未解决的已启用补丁会继续保留在恢复记录里。修复并验证后，下一次 `piup` 先核销记录。确认要放弃恢复或退休补丁时，先核对所有待处理模块，确认没有更新进程，再将记录移到本机安全位置。不要靠删除记录绕过冲突。

目前支持标准用户级 npm 目录，使用 Node.js 24+、Git、npm 和 tar。版本变化时优先按目标文件指纹判断；需要干净对照时只用 `npm pack --offline --ignore-scripts` 读取精确版本，不在真实目录解包。行为探针在权限受限的 Node 子进程中用模拟事件检查关键片段，不连接账号。它依赖可识别的源码结构，不等于完整 UI、网络或宿主兼容性测试。Pi 本体变化及行为相似但实现不同的情况需要人工判断，不自动删除补丁。

## 在新机器和已有机器之间同步

`inventory.json` 是参考清单，包含 15 个全局 Pi 包、一个本地扩展、19 个共享 Skills 和两个插件自带的 Skills。版本用于比较，不是让新机器全部锁版本。执行 `node check.mjs` 对照配置来源、标准安装路径和 Skill 文件是否存在，不会运行插件，也不会列出机器上其他包的私有地址。存在不等于已加载，最终还要用 `pi list` 和实际会话确认。

- 包按清单顺序选装，例如 `pi install npm:@juicesharp/rpiv-todo`。保留工作机特有的插件。两个 Git 来源是个人维护的原生项目，不是上游 fork。
- `titlebar-spinner.ts` 来自对应版本 Pi 的 examples/extensions，可选择复制到用户扩展目录。项目级插件另列，`projectOnly` 指项目中单独声明的包，可能与全局重复。微信、记忆和项目过滤规则不要整套装到全局。
- 共享 Skills 从列出的来源按需安装。已有插件提供的技能可链接到 `~/.agents/skills/<name>`，不要从旧电脑照抄软链接的绝对路径。Rex 用 `rex skill setup`；个人风格技能只记录名字，向我询问私有来源。插件自带的两个技能无需重复装。
### 共享用户指令

每台机器只维护自己的 `~/.agents/AGENTS.md`。新机器和已有机器都先运行 `node instructions.mjs`，按 PATH 检查已安装的 Pi 和 Codex。确认后运行 `node instructions.mjs --apply`，再预览一次；只选一个时两次都追加 `pi` 或 `codex`。

- Pi 的 `~/.pi/agent/AGENTS.md` 和 Codex 的 `~/.codex/AGENTS.md` 指向共享文件，分别尊重 `PI_CODING_AGENT_DIR` 和 `CODEX_HOME`。不修改项目指令。其他工具先核实入口，不猜路径。
- 共享文件缺失时才用 `config/AGENTS.md` 初始化。已有独立文件、错误或失效链接时先停下，在本机比较、备份并确认合并方式，不直接替换。不要把私人指令写回仓库。
- 回退时只删除本次创建且仍指向共享文件的链接，保留共享文件。新开会话核对指令是否生效。

## 自己操作

需要 Node.js 和 Git。在这个目录下运行 `node sync.mjs` 只看差异，不改 Pi。默认目标是 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR` 指定。`PI_CODING_AGENT_DIR` 中的字面量 `~/` 按当前用户主目录展开。脚本不会安装插件。缺少插件时相应模块检查会报错，其他模块仍会列出。只看上下文精简可运行 `node sync.mjs agent workflow todo ask fusion goal`，见[阶段验收、用量对照和逐项回退](context-acceptance.md)。

```sh
node sync.mjs model                 # 预览默认 Provider 和模型
node sync.mjs --apply model         # 确认 Codex 已登录且模型可用后再执行
node sync.mjs style                 # 预览哪些键会变
node sync.mjs --apply style         # 只合并 CC Style 配置
node sync.mjs --apply footer        # 可选：应用底栏补丁，行为见下文
```

一次只写一个模块。包装扩展只调整相关包条目，Todo / Ask 按 guidance 子字段合并，其他 JSON 按顶层键合并，**同名键会替换，包含整个数组**。比如工作机有自己的 Footer 排列，可以不执行 `--apply style`，让 Agent 只合并你想要的键。脚本只支持标准 JSON，拒绝写入符号链接。先让 Pi 完成正在运行的任务，改完 `/reload`，必要时重启。

| 模块 | 内容 | 前提 |
| --- | --- | --- |
| `agent` | 只将 `subagents.json` 的 `toolDescriptionMode` 设为 `compact` | 标准 npm 布局，`@tintinweb/pi-subagents@0.27.0`，见下文 |
| `workflow` | 只将 `subagents.json` 的 `workflowToolExposure` 设为 `skill` | 同上，另需包内 `workflow-authoring` 和 `read` |
| `todo` | 仅精简 `guidance.promptGuidelines` | [RPIV 2.16.0，检查 XDG 根和数组冲突](rpiv-sync.md) |
| `ask` | 精简 `guidance.description` 和 `guidance.promptGuidelines` | [RPIV 2.16.0](rpiv-sync.md) |
| `fusion` | [首次激活再追加四项工具](fusion.md)，保留后台和结果入口 | Pi 1.10.0，pi-background-tasks 2.6.10 |
| `goal` | [随草稿和目标状态加载](goal.md)，不要求先安装 Fusion | Pi 1.10.0，pi-goal-x 0.36.4 |
| `codemode` | 在默认工具旁启用 Codemode，不强制仅用它 | Pi 支持内置 Codemode，已有禁用或 only 策略时人工处理 |
| `theme` | `cc-light/cc-dark` | 已安装 CC Style |
| `model` | 全局默认 `openai-codex/gpt-6.3-astra`，不改思考强度、项目覆盖或登录 | 先用 `pi auth check --provider openai-codex --no-refresh` 和 `pi --list-models gpt-6.3-astra` 核实 |
| `style` | `config/pi-cc-extensions.json`，含 Diff、折叠、双行 Footer、Nerd Font | 已安装 CC Style |
| `footer` | 下列源码补丁 | 标准 npm 布局，`pi-cc-extensions@1.0.27` |
| `long` | `autoEnable: true`，不修改现有子代理策略 | `pi-openai-long-context`，确认渠道支持长上下文 |
| `usage` | 启用 Codex 辅助查询 ChatGPT 套餐额度 | `@narumitw/pi-usage`，用户确认两个登录为同一账号和 workspace 后才可运行 `CONFIRM_SAME_WORKSPACE=yes node sync.mjs --apply usage` |

参考环境：Pi 1.10.0、CC Style 1.0.27、Pi Usage 0.71.3、OpenAI Long Context 0.8.0。不要为套补丁而降级。这里不存认证文件、聊天记录或整份 settings.json。

### 包装扩展的部署与回退

原生配置和扩展分开选。先在要使用的项目目录做预览，`SYNC` 是本仓 `sync.mjs` 的绝对路径。确认版本、作用域、是否有项目覆盖，等后台任务完成并领取结果，退出会写配置的 Pi。命令一次处理一个模块：

```sh
node "$SYNC" fusion goal         # 只看，两个都不启用
node "$SYNC" --apply fusion      # 选择 Fusion
node "$SYNC" --apply goal        # 另选 Goal
node "$SYNC" fusion goal         # 再检查
# 需要撤销某一项时才运行，例如：
# node "$SYNC" --rollback goal
```

`node sync.mjs` 无参数时只预览原有配置项；两个扩展需点名。`install` 是待安装，`current` 是已受管且一致，`update` 表示受管副本可更新。`manual` 表示原先手工部署的副本内容一致，但脚本不知道改动前的包条目。保留现状无需操作。要接管时，从本机安装前的可信备份提取**单个原 npm 条目的 JSON 值**到权限受限的临时文件（不要传整份配置），核对后执行 `node "$SYNC" --apply fusion --adopt-from FILE` 或对应的 `goal` 命令。不能仅凭目前的过滤结果猜测原条目。版本、目录或配置有冲突时先核对，不要强行覆盖。

每项受管部署在 Pi 根下有一份 `.<模块名>-loadout.rollback.json`，不要迁移或提交。`--rollback` 恢复接管前提供的原包条目或首次安装前的原包条目，保留共享文件，不是回到上一版扩展。升级后即使版本不同，回退仍要求宿主和插件版本格式有效、原生入口及文件齐全、受管副本和包条目与本机记录一致。若两项均受管且共享文件有更新，先确认可回退一项，再更新另一项，最后重新安装前一项；期间不要启动 Pi。

两个入口都由用户级 `packages` 持久加载，不再叠加 `-e`。原 npm 包仍负责执行，过滤的只是被包装的入口。`check.mjs` 列出已配置的包装入口，实际加载情况要重启 Pi 开新会话确认：每条命令只出现一次，`bg_result` 和 `activate_fusion` 可见，无目标时保留 `get_goal`、`create_goal`。不能把文件一致当成能命中服务端缓存。见[对照方法](context-acceptance.md)。

### Workflow 按需读取与回退

在目标机器的目标项目目录执行，`SYNC` 指向本仓 `sync.mjs`。无需先应用 `agent`。

```sh
node "$SYNC" workflow             # 预览插件、项目覆盖、配套 Skill 和 read
node "$SYNC" --apply workflow     # 仅从默认或显式 inline 切换
node "$SYNC" --rollback workflow  # 只恢复原字段，不影响 Agent 和其他编辑
```

与 `agent` 共用 Pi 根和版本检查，独立保留本机 `.workflow-skill.rollback.json`（0600，勿分享）。重复应用不刷新记录；字段发生后续修改时停止回退。即使版本已更新、Skill 或 read 不再可用，只要原根下仍有同名包、有效版本和 `src/index.ts`，就可按记录回退未被改过的字段。缺失或异常时先检查插件包内 `skills/workflow-authoring/SKILL.md`；不安装、不修改技能或工具策略。保留 `deferred`、禁用的 Workflow 和项目 `.pi/subagents.json` 暴露覆盖；如仅需调整全局默认值，在无覆盖目录重新预览。

按 Pi 1.10.0 检查用户及项目 `.pi/settings.json` 的 `defaultTools`（用户文件在 Pi 根），两处都要能用 `read`；仅项目加回不够。无法确认直接读取时（如 Codemode only）停止。静态预览看不到运行时过滤、扩展冲突或权限，请在新会话确认 `read` 和 `SubagentWorkflow` 均可用，否则回退。

普通任务不带整篇教程，也无需额外读取。入口和参数保留，仅用户明确要求编排、调用指示执行的 Skill/命令或指定已保存的工作流时才可使用。首次编写脚本通常多 **1 次 read** 和相应的模型续轮，已有参考可复用；跳过文档可能写错脚本 API 或恢复逻辑。`SUBAGENTS_FIXTURE` 用法见下，`agent.test.mjs` 还对照 inline/skill 新会话，使用真实插件声明、Pi 循环与 read，模拟模型响应和 Workflow 执行。无夹具时跳过会话探针；未验证真实模型是否遵循指引、计费或缓存。

### Agent 精简与回退

在**目标项目目录**调用本仓脚本，核对本机 Pi 根、版本及项目覆盖。默认根为 `~/.pi/agent`，可指定 `PI_CODING_AGENT_DIR`；该插件不使用 XDG。`<当前目录>/.pi/subagents.json` 同名字段优先，脚本只读它；即使项目覆盖，应用仍会改变其他项目使用的用户默认值。

```sh
# SYNC 指向本仓 sync.mjs 的绝对路径
node "$SYNC" agent                     # 只读预览；无配置时默认 full
node "$SYNC" --apply agent             # 只改用户描述模式
node "$SYNC" --apply agent --confirm   # 仅当明确要替换 custom 时使用
node "$SYNC" --rollback agent          # 在同一 Pi 根恢复原字段或移除新增字段
```

缺包、缺入口或版本未知时先人工核对安装，不自动安装或降级。损坏的 JSON、未知模式或链接请先人工处理。不要和 Pi 设置编辑并行写入。应用前仅在用户根创建 `.agent-compact.rollback.json`（0600，原模式及配置文件是否为新建），不要分享或提交。重复应用不刷新记录。回退保留其他后续编辑；同字段已变或有遗留记录时停止，人工对照后再处理。

**新开会话**验证。compact 精简类型列表与委派说明，不改参数，也不增加搜索步骤。包存在不代表已启用；请核对禁用规则和实际工具列表。离线用可信的解包目录（带 `dist`，可解析 Pi 1.10.0 及依赖）运行 `SUBAGENTS_FIXTURE=包目录 node --test agent.test.mjs`：隔离新进程对照 full/compact，验证描述变短、参数一致、Agent 和 `get_subagent_result` 已注册，前台显式调用只请求一次模拟 Provider 并返回结果。未提供目录时跳过该项。

自主委派可能减少，未用真实模型验证。自愿实测时固定模型、插件、项目和任务，分别在 full 与 compact 的新会话重复普通问题、明确要求委派和不点名工具的跨文件调查；比较首轮输入、主动委派次数、显式调用成功率及结果是否取回。只分享脱敏汇总；若可达性下降就回退。

## 从 fork 切回原版

| 补丁 | npm 包 | 个人改动 |
| --- | --- | --- |
| `name` | [@pi-archimedes/session-name](https://github.com/archimedes-codes/pi-archimedes) 2.16.0 | 首条输入后台命名、识别展开的 Skill 和用户参数、退出时还原标题 |
| `todo` | [@juicesharp/rpiv-todo](https://github.com/juicesharp/rpiv-mono) 2.16.0 | 全屏向上滚动时隐藏任务浮层 |
| `compact` | [pi-codex-compaction](https://github.com/jvm/pi-mono) 0.3.1 | `/server-compaction now` 立即压缩、`next` 仅下一次合适请求触发。官方 OpenAI Responses 与 Codex OAuth 均接入手动入口，Codex now 仍需在目标账号验证 |

`node plugins.mjs` 默认只检查。比如只想要 Todo 的效果，安装 npm 原版后运行 `node plugins.mjs --apply todo`。基准版本在 `inventory.json`，原版和目标 SHA-256 在 `patches/manifest.json`，每个模块只有一份 `patches/<模块名>.patch`；许可在 `notices/`。若还配置了旧 fork，请先确认原分支已推送、无本地改动，检查项目中的禁用规则，验证 npm 版本和补丁可用后再卸载旧来源，恢复加载顺序和过滤。不要同时加载两份实现。

### 手动压缩

- `/server-compaction next`：不立即发请求。下一次符合条件的普通推理临时使用 1,000 token 阈值，之后恢复原设置。这不是强制服务端立即生成检查点。
- `/server-compaction now`：先等会话空闲，需要一个正常结束的助手回复。OpenAI 保持独立 `/responses/compact`；Codex 使用 Pi 的 Codex OAuth 和 SSE，提交一个 `compaction_trigger`，不跨账号或切换 Provider，不做付费重试。仅接受单个有效、已完成的检查点，保留有上限的最近用户文本。服务端拒绝、取消或结果不完整时不替换历史。
- Codex 的手动路径参考 [Codex Remote V2](https://github.com/openai/codex/blob/main/codex-rs/core/src/compact_remote_v2_attempt.rs)，不是公开 API 保证。离线测试复用了 Pi 的请求序列化及 SSE 解析，**没有证明特定订阅已开放这个能力**。切换 Provider 时建议新建会话，旧加密检查点不能跨路由复用。先保留两个登录。
- 安装或从旧版升级：先 `node plugins.mjs compact`，确认后 `node plugins.mjs --apply compact`，在目标 Pi 会话执行 `/reload`。即时压缩、Codex 和阈值查询都在 `patches/compact.patch` 中。
- 验证：`sh scripts/test-codex.sh` 使用本机 Pi 的公开模块、临时插件副本和模拟 HTTP；要求本地 npm 缓存有 0.3.1，或指定 `PIUP_ORIGINALS`。非托管安装可用 `PI_TEST_HOST` 指向含 Pi 的 node_modules 的父目录。检查重复安装一致性、两条路由、一次性阈值、失败保护、用量和工具续接，不调用真实模型。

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

配套的 `patches/compact.patch` 通过 Pi 事件返回常规阈值，能区分失败暂停、当前请求被跳过和一次性的 `next`。不装这个补丁时，如果 Pi 注册了 `server-compaction` 命令，底栏按 0.3.1 的路由、启动参数和当前分支设置估算，无法判断内部暂停或单次请求兼容性。没有插件时只看 Pi 本地设置。大段工具输出可能直接跨过预警线。

这不是订阅扣费通知。上次输入和下次上下文估计是两件事，模型回报的用量也可能不完整。实际价格看渠道与合约：[OpenAI](https://developers.openai.com/api/docs/pricing/)、[Gemini](https://ai.google.dev/gemini-api/docs/pricing)、[Claude](https://platform.claude.com/docs/en/about-claude/pricing)。

### 增量工具联合回归

```sh
node --test test.mjs piup.test.mjs todo-overlay.test.mjs context.test.mjs fusion.test.mjs goal.test.mjs combined.test.mjs
# 可选：指向可信、本机已安装且依赖齐全的 @earendil-works/pi-ai 1.10.0 包根目录
PI_AI_FIXTURE=/path/to/pi-ai node --test combined.test.mjs
# 以下两个变量指向可信的解包目录。测试复制公开插件文件，用假 pi 命令和临时 HOME，不升级本机。
GOAL_FIXTURE=/path/to/pi-goal-x FUSION_FIXTURE=/path/to/pi-background-tasks node --test maintenance.test.mjs
# 同时提供可信的原版 pi-codex-compaction 0.3.1（位于 originals/pi-codex-compaction）
PI_AI_FIXTURE=/path/to/pi-ai PIUP_ORIGINALS=/path/to/originals node --test combined.test.mjs
```

`maintenance.test.mjs` 串起两项部署、只读审计、从其他目录调用软链接 `piup`、独立回退。完整的升级对照用例还要求 `PIUP_ORIGINALS` 在原有四个基准包外包含对应版本的 `pi-goal-x`、`pi-background-tasks`、`@tintinweb/pi-subagents`、`@juicesharp/rpiv-ask-user-question` 和 `@juicesharp/rpiv-config`。`FUSION_PI_FIXTURE` 指向可信 Pi 1.10.0 的 `pi-coding-agent` 包目录时，`test.mjs` 还会检查三条手动命令能被 Pi 发现且不占默认提示词。没有对应夹具时测试会跳过。

联合测试不联网。两个仓内扩展共用模拟宿主和合成插件工厂；默认跳过三项 Pi 序列化用例。指定夹具后，用真实 `prepareResponsesPrompt` 检查有序 `input` 和工具表，覆盖 26 轮不激活、12 轮后两种激活顺序、重复使用、完成、空闲压缩和重新激活。早期指令被改写时对照必须失败。

**压缩时仍检查空闲，但只允许已确认无适配器的 Pi 原生压缩回收工具。** 两个模块都核对 `session_compact`、分支检查点和 `pi.getCommands()`。发现 `server-compaction` 命令就保留已激活工具，即使本次是原生压缩或服务端压缩开关关闭。扩展检查点（含自动和 standalone）、命令查询失败或来源不明也保留。撤权和任务禁用始终优先。

双夹具回归模拟检查点折叠旧工具表，用真实 `prepareResponsesPrompt` 和 `hybridTools` 检查序列化 JSON。负对照隐藏适配器后空闲回收，8 个请求中 Goal 和 Fusion 重新激活各改写一次顶层工具表，**这种路径不能推广**。正例注册命令后保留工具，两轮重复使用两个扩展，压缩后 28 个请求的完整请求头不变、`input` 按原顺序追加。缺任一夹具即跳过。未执行插件的鉴权、检查点回放和后续传输钩子。

**不是服务端缓存证明。** 消息投影、缓存键和压缩后的新历史由测试构造，不代表真实插件、Pi 完整会话、线上检查点、最终网络请求或模型选择。压缩前后不比较；`cacheRead`、额外耗时和实际节省均未验证。按[配对实测方法](context-acceptance.md)另行授权验证前不推广；前缀重写或工具不可达时退回原生曝光。

本仓提交启用 Gitmoji 校验：`git config core.hooksPath .githooks`（需 Python 3）。验证：`node --test test.mjs *.test.mjs`。完整离线回归需提供四个参考 npm 包解包后的目录 `PIUP_ORIGINALS/<包名>`（含 scope）和 `CC_ORIGINAL`（原版 CC 的 footer.ts 路径）。未提供时相关用例会跳过。可在有本地缓存时运行 `sh scripts/test-offline.sh`；不下载包、不执行安装脚本，测试用假的 pi 命令模拟升级。
