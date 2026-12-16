# Fusion：单机按需加载（实验，默认关闭）

只替换 `pi-background-tasks` 的后台入口，不改安装包。优先按 [README 的同步流程](README.md#包装扩展的部署与回退) 操作：`node sync.mjs fusion` 预览，确认后 `node sync.mjs --apply fusion`。持久化入口不需要另传 `-e`。已有手工部署时先确认注册方式，不要重复安装。部分 Codex 路由已做过[缓存对照](context-acceptance.md)，不代表本机已验证。

## 先预览，再决定是否启用

```sh
# AGENT 指向目标 Pi 实际 agent-dir；REPO 指向本仓。只读，不导入插件。
BG="$AGENT/npm/node_modules/pi-background-tasks"
node "$REPO/extensions/fusion/preview.mjs" "$BG"
```

- 只支持 Pi 1.10.0 和该目录中已安装、可信的 2.6.10。预览核对 manifest 及入口、工厂、Fusion、结果模块的发行文件指纹，不检查账号、不检测远端能力，也不证明整个依赖树可信。缺包、项目另装副本、其他安装布局或预览失败时保留原配置，不安装。运行时版本/指纹不同且入口仍可导入时直接交给原工厂；入口已移除则需手工回退。
- 检查个人和项目 `packages`、工具过滤、插件功能开关、额外 `-e`、项目可信状态及启动顺序。只在本来允许 Fusion 和 `bg_result` 的范围使用；不能把仅项目启用变成全局启用。不使用重写首条 system、折叠历史、改写声明或反复强制上架的其他扩展。无法独占、已有自定义 profile 或无法验证最终请求时不启用。
- 只接管 `openai-responses` / `openai-codex-responses` 且模型 `compat.supportsMidConvoSystemMessages` 与 `compat.supportsAdditionalTools` 都明确为 `true` 的路由。不要为通过检查而强填能力。未知、不支持、已发现强制提示、抢先激活或注册不全时告警并保留原生获准工具；部分启用时不补齐缺项。新宿主恢复时，若标记为已打开但四项全空、入口和结果工具仍获准且可用，则保留入口供再次激活，不凭标记直接打开。运行中撤权、切树前撤权或宿主拒绝激活时停止动态激活并移除自有入口，不改同名外部工具。运行时不能证明后置扩展或代理没有改写请求。

## 旧版手工部署参考（不要与脚本混用）

1. 等后台任务结束并领取结果，退出 Pi。仅在本机记下原包条目及启动参数。先确认 `$AGENT/opt/` 是普通目录或可新建，`$AGENT/opt/fusion/` 未占用。将同一提交的 `extensions/compaction.mjs` 复制到 `$AGENT/opt/compaction.mjs`（与 Goal 共用），再将 `extensions/fusion/` 整个目录复制到 `$AGENT/opt/fusion/`，使 `idle.mjs` 能导入 `../compaction.mjs`。共享文件已存在时仅复用逐字节相同的普通文件；遇到符号链接、内容不同或其他冲突就停止，不覆盖、不改配置。

   在**原作用域**修改该包的过滤字段，不替换整个数组。以下仅示意原本无自定义过滤的一个条目，保留原 `source` 和其他字段：

   ```json
   { "source": "npm:pi-background-tasks", "extensions": ["dist/extensions/anthropic-attribution.js"] }
   ```

   即从原允许集合仅排除 `dist/extensions/background-tasks.js`，不要开启原先禁用的 attribution。不要让多个包、副本或旧启动参数重复加载原入口。
2. 在该机器的专用启动命令使用 `pi -e "$AGENT/opt/fusion/entry.ts"`，保留原启动参数，包装入口置于 `pi-codex-compaction` **之前**。Pi 1.10.0 先加载 CLI 扩展再加载设置中的包。只改过滤而漏掉 `-e` 会使普通后台功能也缺失；若共用设置的所有启动方式不能一同调整，不采用。启动原插件仍有其正常初始化行为，不属于离线测试。检查加载来源、顺序、冲突及告警；不要为测试发送付费请求。
3. 用新会话对照。普通后台、delegate、通知、审批、`/fusion`、`/fusion-models` 和 `bg_result` 仍走原工厂。`activate_fusion` 只追加四项及各自规则，通常多一次工具调用和续轮，不启动任务。后续直接调用；收到终态通知后按任务 ID 取一次结果，不轮询。命令 `/fusion` 是**实际启动**，不是激活入口。原插件不保证 Fusion 跨 reload 续跑。
4. 回退：等任务结束，退出，撤销该 `-e` 并仅恢复本次排除的原入口，保留后续本地编辑；若条目已变先人工合并。重开新会话检查原四项、命令与结果入口，再移除未改动的 `$AGENT/opt/fusion/` 副本。单独回退 Fusion 时保留共享的 `$AGENT/opt/compaction.mjs`。出现重复声明、不可达、权限异常或历史改写立即回退。

## 回收边界

普通轮次、任务结束、结果领取均不卸载。只在本次实例从新会话完整观察、至少一个无相关使用的请求运行正常结束、Pi 空闲无排队、无在途调用和未取结果时，才考虑回收。启动回执按任务 ID 跟踪，`bg_result` 同 ID 的 committed / failed / cancelled 才结清。命令会在私有闭包启动，无可信任务 ID；从调用前即保护本实例。异常回执、恢复、切树、重载等不确定状态也保留，不影响其他会话。只在本机会话写入版本化开关标记，不保存任务内容。

只有 `session_compact` 和分支最新检查点一致、均确认是 Pi 原生压缩，且 `pi.getCommands()` 确认无 `server-compaction` 适配器时，才允许移除本实例管理的四项，下次须重新激活。命令存在（即使关闭压缩）、扩展检查点（含自动和 standalone）或检测不确定时，空闲也保留，但不恢复已撤权限。取消、失败、重试及已发出新请求的窗口均不追删。原因是检查点可能保留旧声明，回收后再激活会让 `hybridTools` 改写顶层工具表，见 [联合回归](README.md)。

## 离线和自愿实测

```sh
node --test test.mjs piup.test.mjs fusion.test.mjs
# 可选：PI_PACKAGE 指向可信 Pi 1.10.0 包目录，仅用其加载器加载临时替身；BG 只读指纹。
FUSION_PI_FIXTURE="$PI_PACKAGE" FUSION_FIXTURE="$BG" node --test fusion.test.mjs
```

离线用模拟宿主、命令、通知和 Provider，按顺序回放合成请求，检查工具和指导同步、延迟激活、恢复、撤权与压缩。没有执行真实后台工厂、子进程、真实 Provider 序列化或付费模型；指纹和模拟调用不是端到端线上证据。

仅在另行授权后按[真实对照与数字汇总](context-acceptance.md)重复交替比较原生与动态。分别测试普通算术、明确要求 Fusion、不提工具名的多模型推理、只读仓库调查、指定公开 URL 和用途（非搜索）、结构化只读验证。分别记可见性、实际选择、权限、通知、取回、初始/首次/复用输入和额外调用。固定模型、档位、目录和插件，长历史中途激活，对照等长不激活续写并继续多轮。核对所有适配器之后的完整请求前缀、既有声明和指令顺序、缓存键；按上次可复用输入对比 cacheRead 缺口，另记新增、未缓存输入及延迟。冷启动、过期、换路、撤权、压缩分组，不以单次命中作保证。仅公开脱敏汇总；缺测均为未验证。
