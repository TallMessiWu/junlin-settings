---
name: junlin-update-settings
description: 手动把本机 Pi 插件、Skills、配置和补丁的取舍整理回 junlin-settings，区分全局偏好与单机例外。
disable-model-invocation: true
---

# 从本机维护配置仓

从当前 SKILL.md 所在目录解析 `../../..`，找到 junlin-settings。先看仓库 AGENTS.md、`git status --short --branch` 和 README.md 中对应模块，在该仓库工作，不在用户当前项目里写文件。若找不到仓库，先询问路径。尊重 `PI_CODING_AGENT_DIR`。

默认方向是**本机 → 仓库**，不要把仓库基线反向覆盖本机。参数是用户意图；无参数只盘点并建议。`/skill:junlin-update-settings` 不等于授权安装、卸载、改其他机器、提交或推送。

1. 对照 `inventory.json` 运行 `node check.mjs`、`node sync.mjs`、`node audit.mjs` 和 `pi --version`。不要运行 `piup`。检查本机用户级包的 `source`、实际 package.json 版本、独立扩展及共享 Skills 名称；另查项目级过滤和同名遮蔽。只提取必要字段，不输出原始私有 URL、账号、令牌或整份 settings。不要读取 auth.json、会话或私有 Skill 正文。`check.mjs` 对额外包只报数量，不能当成完整差异。
   - 分开比较原生配置（Agent compact、Workflow skill、Todo/Ask guidance）、源码补丁与本地扩展。尊重 `XDG_CONFIG_HOME`，不要把 Todo 行为规则和 UI 补丁混在一起。对照插件新旧默认规则，只整理有意保留的跨机差异，不复制个人指导全文。
   - 对照 `fusion.md`、`goal.md` 和 `node sync.mjs fusion goal` 核对原 npm 条目过滤、包装入口、共享 `compaction.mjs` 及实际加载顺序。`extensions: []` 可能是用包装入口替代原入口，不能仅据此判断用户禁用了 Goal。识别手动副本、旧版和本机改动，禁止把本机绝对路径、回退记录或整份包数组写入仓库。仓库 → 本机请改用 `junlin-sync-settings`。
2. 列出新增、移除、版本漂移和配置差异。每项区分全局推荐、特定用途、仅本机、未决定。默认忽略本机缺少的包和纯版本漂移。用户只说“不好用”时先问具体问题，以及想本机停用、从推荐清单移除、替换还是修补。一次问完未明确的选择，明确授权的部分不必反复确认。
3. 新增推荐插件时核实公开来源、版本、安装范围、依赖和冲突，按实际加载顺序编辑 `inventory.json`。登记随包 Skills，只有可跨机复用的非敏感配置键才写入 `config/`。项目插件不要变成全局默认。私有资源只留经用户同意的占位名。不要保存绝对路径、内部域名或未脱敏的 Git 地址。
4. 移除或替换时检查 `packageSkills`、`projectOnly`、配置模块、README、PROMPT、补丁和测试的引用。移出清单不等于删除本机文件；不要擅自删除补丁或让 `piup` 继续恢复已决定退役的功能。若只保留某些机器使用，保留可选安装说明。不要只改 `inventory.json` 的 Pi 版本来跳过 `piup` 审查。
5. 新增补丁、升级基线或怀疑原生已有功能时，先读相邻的 `../junlin-check-patches/SKILL.md`（从解析后的真实目录算起），按其审查流程逐项比对，报告替代项，优先用原生方案；不要因一个版本变化就自动重打旧补丁。
6. 只修改已确认的仓库文件。同步更新模块预览、部署与回退、`audit.mjs` 和 `piup` 的兼容检查、测试及使用说明。用 `git diff --check`、`node --test test.mjs *.test.mjs` 和相关预览验证，区分单机例外与错误。涉及工具声明时，按 `context-acceptance.md` 复查增量消息顺序、压缩边界和撤权；只跑模拟升级，不操作真实安装，不调用付费模型。汇报改动、未同步项和测试范围。公开前审查新增文件和暂存区，执行 Gitleaks。提交和推送仅在用户授权后按本仓 Gitmoji 规范操作。
