# junlin-settings

我想在不同电脑上用差不多的 Pi，但不想把工作机的插件、账号和模型都改成个人电脑那一套。所以这里只放可以单独选的配置和补丁，不同步整个 `~/.pi`。

把这个目录复制到新机器，打开 Pi，发给 Agent：

> 读一下 junlin-settings/PROMPT.md，按里面的步骤先检查这台机器，给我一个迁移方案，确认后再改。

## 在新机器和已有机器之间同步

`inventory.json` 是参考清单，包含 16 个全局 Pi 包、一个本地扩展、19 个共享 Skills 和两个插件自带的 Skills。版本用于比较，不是让新机器全部锁版本。执行 `node check.mjs` 对照配置来源、标准安装路径和 Skill 文件是否存在，不会运行插件，也不会列出机器上其他包的私有地址。存在不等于已加载，最终还要用 `pi list` 和实际会话确认。

- 包按清单顺序选装，例如 `pi install npm:@juicesharp/rpiv-todo`。保留工作机特有的插件。两个 Git 来源是个人维护的原生项目，不是上游 fork。
- `titlebar-spinner.ts` 来自对应版本 Pi 的 examples/extensions，可选择复制到用户扩展目录。项目级插件另列，`projectOnly` 指项目中单独声明的包，可能与全局重复。微信、记忆和项目过滤规则不要整套装到全局。
- 共享 Skills 从列出的来源按需安装。已有插件提供的技能可链接到 `~/.agents/skills/<name>`，不要从旧电脑照抄软链接的绝对路径。Rex 用 `rex skill setup`；个人风格技能只记录名字，向我询问私有来源。插件自带的两个技能无需重复装。
- `config/AGENTS.md` 只有我的 Rex 术语偏好。若需要，手动合并到用户指令文件，不要替换目标机器的已有指令。

## 自己操作

需要 Node.js 和 Git。在这个目录下运行 `node sync.mjs` 只看差异，不改 Pi。默认目标是 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR` 指定。脚本不会安装插件。缺少 CC 时 `footer` 检查会报错，其他模块仍会列出。

```sh
node sync.mjs style                 # 预览哪些键会变
node sync.mjs --apply style         # 只合并 CC Style 配置
node sync.mjs --apply footer        # 可选：重放三个补丁，顺序见下文
```

一次只写一个模块。JSON 按顶层键合并，**同名键会替换，包含整个数组**。比如工作机有自己的 Footer 排列，可以不执行 `--apply style`，让 Agent 只合并你想要的键。脚本只支持标准 JSON，拒绝写入符号链接。先让 Pi 完成正在运行的任务，改完 `/reload`，必要时重启。

| 模块 | 内容 | 前提 |
| --- | --- | --- |
| `codemode` | 在默认工具旁启用 Codemode，不强制仅用它 | Pi 支持内置 Codemode，已有禁用或 only 策略时人工处理 |
| `theme` | `cc-light/cc-dark` | 已安装 CC Style |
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
| `compact` | [pi-codex-compaction](https://github.com/jvm/pi-mono) 0.3.1 | `/server-compaction now` 立即压缩、`next` 仅下一次合适请求触发。手动入口仅限官方 OpenAI Responses，保留新版 Codex 自动压缩 |

`node plugins.mjs` 默认只检查。比如只想要 Todo 的效果，安装 npm 原版后运行 `node plugins.mjs --apply todo`。补丁、基准和目标 SHA-256 在 `patches/plugins/`；许可在 `notices/`。若还配置了旧 fork，请先确认原分支已推送、无本地改动，检查项目中的禁用规则，验证 npm 版本和补丁可用后再卸载旧来源，恢复加载顺序和过滤。不要同时加载两份实现。

### 更新之后

```sh
pi update --extensions
node check.mjs
node plugins.mjs
node sync.mjs footer
```

**Pi 不会自动重打补丁。** 如果预览提示可应用，按需执行 `node plugins.mjs --apply name todo compact` 或 `node sync.mjs --apply footer`。不用的项不要选。脚本逐包处理，不是跨包事务。若上游升级，先在干净目录解包新版本，对比是否已合入功能，移植剩余改动，重生成 diff、前后哈希和版本号，跑回归测试。不要为了通过校验只改哈希。重新加载前确认没有意外差异。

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

本仓提交启用 Gitmoji 校验：`git config core.hooksPath .githooks`（需 Python 3）。验证：`node --test test.mjs`。要额外验证原版重放，设置 `CC_ORIGINAL` 指向从 npm 1.0.27 解包出的原始 `footer.ts`，测试只在临时副本里写入。
