# 单机精简 Todo / Ask（#4）

在目标机器上用 `node sync.mjs todo ask` 预览两项。先核对输出中的 Pi 根、版本、配置路径和字段，再选一个模块。共享入口支持 `node sync.mjs --apply ask`、确认冲突后的 `node sync.mjs --apply ask --confirm` 和 `node sync.mjs --rollback ask`（Todo 替换为 `todo`）。下列独立入口仍可用，两个入口共用同一份回退记录和按模块匹配的 `CONFIRM_RPIV`；独立入口不传模块仅预览这两项。

```sh
node rpiv-sync.mjs
node rpiv-sync.mjs todo
node rpiv-sync.mjs --apply todo
node rpiv-sync.mjs --apply ask
# 仅在读过本机规则、确认愿意替换冲突字段后使用（Todo 改为 todo）
CONFIRM_RPIV=ask node rpiv-sync.mjs --apply ask
node rpiv-sync.mjs --rollback ask
node rpiv-sync.mjs --rollback todo
```

- 仅检查 `${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules/@juicesharp/` 下对应的 `rpiv-todo` 或 `rpiv-ask-user-question` 2.16.0。预览和应用要求版本匹配。升级后回退只要求同名包、有效版本和普通文件 `index.ts`，且目标字段仍与上次写入的记录一致。缺失时保留本机记录，备份现状再人工合并。缺包先检查根与安装来源，其他版本先人工对照，脚本不安装、不降级。安装不代表启用，请另查项目和 Pi 的插件过滤；不写项目文件或 Pi 设置。
- 这两个版本从 `XDG_CONFIG_HOME/<包短名>/config.json` 读取 guidance，不读项目 guidance。空或相对根使用 `~/.config`，支持 `~`、`~/…`。自定义根缺文件但旧根有时，插件回读旧文件；脚本拒绝遮蔽它，先手动迁移或选用旧根。不同 Pi 根共用一个 XDG 根会看到相同设置。
- Todo 仅替换 `guidance.promptGuidelines`；Ask 另替换 `guidance.description`。数组整体替换，不拼接；不同的已有值需按模块确认。保留自定义 snippet、其他字段和未选模块。损坏 JSON、非法 guidance、链接或异常文件先人工处理。不要并发编辑。预览不写入；重复应用一致时不写入。应用或回退后重载插件并检查实际可用工具。
- 写入前在配置同目录独占创建 `.rpiv-sync-rollback.json`（0600，仅记录变更字段与恢复标志），再通过同目录临时文件替换配置。记录可能含本地规则，**不要上传或跨机复制**。回退保留后续无关编辑；若目标已变则停止，人工比对后先恢复目标字段到应用后的值再回退。异常中断留有记录时先核对配置与记录，不要直接覆盖；新建配置回退后若无其他字段则删除文件。

## 离线验收

`node --test test.mjs piup.test.mjs rpiv-sync.test.mjs rpiv-tools.test.mjs`。默认不下载依赖；没有 `RPIV_FIXTURE_DIR` 时跳过真实插件注册探针。复跑探针时将它指向可信临时目录，内含三个公开 npm 包 2.16.0 解包后的 `rpiv-todo/`、`rpiv-ask-user-question/`、`rpiv-config/`（各自根下有 package.json），以及 `node_modules/{typescript,typebox}`（验证版本 5.9.3、1.1.38）。使用支持 `module.registerHooks` 的 Node。探针执行这些本地源码，模拟 Pi 与 RPC，不运行真实终端界面。

本次离线注册对照：仅合计 description 与各条 promptGuidelines 的字符数，Todo 2375 → 972，Ask 2852 → 462。省去示例和部分界面细节，不改变 Schema、暴露方式或新增调用。模拟任务失败后原项仍在进行中，另建阻塞项；Ask 可直接单选、预览、多选和自定义输入。未测真实模型选择、Provider 缓存、计费或延迟，字符差不是 token 承诺。
