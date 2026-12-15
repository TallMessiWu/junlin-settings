# 第一阶段：按机器验收

在目标项目目录执行 `node "$SYNC" agent workflow todo ask`（`SYNC` 为本仓 `sync.mjs`）。核对 Pi、XDG 根、插件版本、实际启用与项目覆盖；缺包、版本未知、链接、坏 JSON、旧根遮蔽或缺读取能力时先处理原因，不安装或强行覆盖。一次只选一个：

| 模块 | 应用 | 回退 | 预期影响 |
| --- | --- | --- | --- |
| Agent | `node "$SYNC" --apply agent` | `node "$SYNC" --rollback agent` | 描述缩短，无额外搜索；复核自主委派 |
| Workflow | `node "$SYNC" --apply workflow` | `node "$SYNC" --rollback workflow` | 普通任务不读教程，首次写脚本通常多一次 read 和续轮 |
| Todo | `node "$SYNC" --apply todo` | `node "$SYNC" --rollback todo` | 仅指导数组，不加调用；复核失败与依赖 |
| Ask | `node "$SYNC" --apply ask` | `node "$SYNC" --rollback ask` | 指导数组和描述，不加调用；复核预览与约束 |

**先回退，再升级或卸载插件。** `--rollback` 也检查同一 Pi 根下的包名、版本和普通文件入口：Agent/Workflow 需要 `@tintinweb/pi-subagents` 0.27.0（`src/index.ts`，回退不要求 Skill 或 read）；Todo/Ask 各需对应的 `@juicesharp` 插件 2.16.0（`index.ts`）和原配置根。缺包、缺入口或版本不符时脚本停止；先备份现状，按本机记录人工合并目标字段，不自动降级。

有自定义值先对照本机规则，确实要替换才在单项应用末尾加 `--confirm`（不适用于 Workflow）。数组整体替换。Agent 项目覆盖仍优先，Workflow 暴露覆盖阻止写入；[RPIV](rpiv-sync.md) 看 XDG，不改项目。不要并发编辑。每步重开会话，重新预览。失败后核对该项和本机回退记录，再重试；已成功的其他项不会自动撤销。回退冲突时先人工保存后续编辑、核对并恢复应用后的目标字段，再回退；不复制回退文件到其他机器。

## 离线基线与证据范围

```sh
node --test test.mjs piup.test.mjs agent.test.mjs rpiv-sync.test.mjs rpiv-tools.test.mjs context.test.mjs
```

默认不联网。两台临时机器覆盖全选、部分选、逆序、重复、覆盖、冲突恢复、单项撤销；单模块测试另注入写入故障。`context.test.mjs` 验证合成请求序列与数字汇总，不代表真实 Provider。按 [README](README.md) 和 [RPIV](rpiv-sync.md) 提供可信 `SUBAGENTS_FIXTURE`、`RPIV_FIXTURE_DIR` 才执行插件对照；没有目录即跳过，不算通过。

原始和精简各开新会话，分别记录 **可见**（声明、参数与限制）、**可执行**（调用与结果链）、**实际选择**（仅真实模型，记成功次数/尝试次数）。以下任务两边用同一输入和环境：

| 任务 | 离线插件探针与人工复核点 |
| --- | --- |
| 普通算术 | 不调用工具或预读教程 |
| 明确要求用 Agent 调查；另给可独立并行的两个调查，不提工具名 | 检查 Agent 和结果入口，脚本分别委派并返回模拟结果；未点名时是否自主选择须单独实测 |
| 明确授权写并运行 Workflow | 保留授权条件，两边均模拟执行，skill 先读配套文档；普通请求不得启动 |
| 任务执行失败 | 已开始项仍进行中，另建阻塞项，不假报完成；人工复核依赖与及时更新 |
| 要求比较两个布局并选择特性 | 推荐在前，单选有预览，多选和自定义输入可用，非法选项被拒 |

**阶段摘要**：默认回归只证明配置与测试工具行为。未提供夹具时插件执行未验证；所有真实模型选择、API 用量、延迟与服务端缓存未验证。逐机记录版本组合、模块、三层结果、额外轮次和跳过原因。若关键调用退化可复现，逐项撤销定位，修复复测或排除该项；不以估算节省量作为推广门槛。

## 多轮前缀回放（供 #6 / #7）

`import { requestReplay } from './scripts/request-replay.mjs'`。每个新会话创建一个 `capture = requestReplay(item => item.type === 'declaration' && item.name)`，按实际声明格式提供稳定的唯一标识选择器。模拟 Provider 每次收到最终请求就调用 `capture({ provider, model, cacheKey, system, rules, tools, input })`。传完整 JSON 值及其他固定头字段，不排序、不删规则；`input` 是按发送顺序排列的全部历史项（含增量声明、调用和结果），固定工具表放 `tools`。显式无值用 `null`；不能观测时标未验证。比较相邻请求的固定头和每个既有项的 JSON 序列化，不是原始 HTTP 字节或服务端命中证明。

无激活和多轮后中途激活都要继续多轮，另断言预期声明首次出现的位置及次数。重载、恢复、任务完成不得重置比较器。只有确实压缩、显式撤权、切换 Provider 才传第二参数 `compaction`、`revoke`、`provider-change`，记下返回的 epoch（跨界不比较，不能计为命中）。负对照改写早期指令或顺序必须失败。`context.test.mjs` 只测回放器；[联合回归](README.md#增量工具联合回归)接入 Fusion 与 Goal 两个扩展，可选真实 Pi Responses 序列化。能力未知或前缀不稳时保留原生暴露，不推广。

适配器回归要区分两条路径：负对照隐藏 `server-compaction` 命令但仍调用 `hybridTools`，空闲回收后重新激活会改写顶层工具表；保护路径检测到该命令后保留已激活工具，压缩后同一窗口内复用时应保持请求头不变、`input` 按序追加。只有双夹具齐备才验证这两条路径，不能据此推断服务端缓存命中。

## 真实对照：仅自愿，可能收费

1. 经授权另行手动运行。固定 Provider、模型、思考档、Pi 与插件版本和集合、目录与文件状态、权限、提示和回答。交替顺序重复多对独立会话，每个场景单独比较 `original` 与 `stage1`；记录中位数、范围、样本数及失败。不要把脚本选择当作模型选择。
2. 分开记首请求 `initial`、首次使用 `first`、再次使用 `reuse`，每阶段含其全部续轮，不能重复计数。子调用单独分组，不与主会话共用前缀。未来对照 `control` 与 `activation`：相同长历史、多次普通工具返回后，一边正常等长续写，一边延迟激活，再继续多轮。记录新增内容长度、额外请求、端到端耗时；冷启动、过期、压缩、换路、跨组预热单列。
3. 每次请求手工摘取数字。`estimate` 为统一客户端 token 估计；`input` 为 API 总输入（含缓存，若 SDK 分列须按提供商口径补齐读/写，勿重复加），`cacheRead` 为实际读缓存 token，`reusable` 为上次请求中可复用的旧输入 token（完整前缀保留时用上轮总输入，不含本轮新增），`ms` 为请求耗时整数毫秒。不知道就省略。仅把数字送入本地汇总器，一次一组配对，以下为虚构示例：

```sh
node scripts/context-usage.mjs <<'JSON'
{"original":{"initial":[{"estimate":105,"input":100,"cacheRead":0,"ms":90}]},"stage1":{"initial":[{"estimate":83,"input":80,"cacheRead":0,"ms":85}],"first":[{"input":120,"cacheRead":80,"reusable":80,"ms":95}]}}
JSON
```

输出每组请求数和各列合计；缺测为未验证。`uncached = input - cacheRead`，`gap` 逐请求累计 `max(0, reusable - cacheRead)`，避免后来命中抵消先前缺口。对比两臂的旧输入缺口与新增输入，不只看命中比例；缺口可能来自分块等因素，不能证明历史被改写。耗时之和不等于并发墙钟时间。只发布脱敏汇总，不保存请求、凭据、机器路径或会话到仓库。
