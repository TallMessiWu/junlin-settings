---
name: junlin-sync-settings
description: 从 junlin-settings 向选定机器预览、部署、更新或回退 Pi 配置、插件补丁和增量工具扩展。仅手动调用。
disable-model-invocation: true
---

# 从仓库同步到这台机器

这是**仓库 → 目标机器**。从本文件所在目录解析 `../../..`，先读仓库 `AGENTS.md` 和 `README.md`，按所选模块核对 `inventory.json`、`sync.mjs` 和 `plugins.mjs`。不要把当前项目当成配置仓库。反向整理偏好用 `junlin-update-settings`；升级后的兼容性复核用 `junlin-check-patches`。同步不等于升级，不运行 `piup`、`pi update`，也不提交或推送。

## 先确认范围

- 无参数、只检查、先看看：仅做只读盘点，连仓库也不拉取。若要求同步最新版本，先看 `git status -sb` 和远端身份，确认目标仓库、干净的 `main`、无并行编辑后才 `git pull --ff-only origin main`，重读有变化的指令。不切分支、不重置、不覆盖本机修改。
- 明确指定模块时只处理这些模块。**完整同步包含 agent、workflow、todo、ask、fusion、goal 六项**，不是只写四项 JSON。其余按本机已选模块和明确要求处理，不把参考清单当全量安装令。已明确授权的范围无需反复询问；未指定机器、安装范围不明、切换账号/模型、接管手动部署或覆盖自定义值时，一次列出需要决定的项，等我确认。明确禁用和项目例外优先。
- 只操作目标机器。在目标环境解析 `PI_CODING_AGENT_DIR`、`XDG_CONFIG_HOME`、工作目录和项目覆盖，不能把另一台机器的绝对路径或软链接搬过来。不要查看或迁移认证文件、私有 Skill 正文和会话，不输出整份配置或私有来源。

## 共享用户指令

新机、已有机器和完整同步都运行 `node instructions.mjs`，检查 PATH 中的 Pi、Codex。按 README「共享用户指令」列入同步方案；确认后运行 `node instructions.mjs --apply`，再预览核对。仅选一个时两次都追加对应名称。只检查或仅指定其他模块时不建链接。共享源为目标机的 `~/.agents/AGENTS.md`，遇到独立文件、错误或失效链接先停下，确认备份和合并方式，不覆盖、不输出私人指令。

## 先预览，再逐项应用

1. 在仓库运行 `pi --version`、`node -v`、`node check.mjs`、`node audit.mjs`、`node sync.mjs`。区分未选、缺依赖、已一致、版本漂移、未知本机修改和运行时未验证。审计退出码 2 需要人工复核。需要判断项目覆盖时，在目标项目用配置仓脚本的绝对路径再预览。不要把缺少未选插件当作整机失败。
2. 只从 `inventory.json` 核实的来源按授权范围选装，不降级、卸载或把项目包全局化。共享 Skills 按 README 选装，私有来源先问，不重复装随包项。三个维护 Skill 留在仓库。仅按要求链接 `piup`，不覆盖已有命令。
   - 只选部分键时精确合并，不套用整个模块。Codemode 不用 only；支持的模型默认启用 Long Context，与隐藏 Footer 标记分开。
   - 保留其他登录和项目模型，不替人登录。切换默认模型前按 README 核实 Codex 登录和模型可用性，不满足就跳过并说明。`usage` 还需同账号同 workspace 确认。
3. 等写配置的会话和后台任务结束，备份目标机器将改动的字段和文件，保留本机回退记录。完整同步先预览 `node sync.mjs agent workflow todo ask fusion goal`，部分同步只列选中项。先处理原生配置，再分别处理两个扩展。对选中的兼容项逐个运行 `node sync.mjs --apply 模块名`，每次立即复查。冲突先停，不默认加 `--confirm` 或设置确认环境变量，不手工绕过安全检查。Todo 的 guidance 和 `node plugins.mjs --apply todo` 的 UI 补丁不是同一件事。
4. 动态模块先读 `fusion.md`、`goal.md`、`context-acceptance.md`。检查原插件过滤、本地入口、共享 `compaction.mjs` 及相对压缩插件的顺序。不能重复加载原入口，不能丢失后台、授权和结果通道，也不能把禁用项重新启用。`manual` 不等于需要重装。接管只在明确授权、内容一致且拿得到可信的安装前备份时进行：提取单个原包条目到权限受限的临时 JSON 文件，使用 `--apply 模块名 --adopt-from FILE`，用后删临时文件。不要传整份配置或猜原值。遇共享文件更新冲突，说明先回退另一项、更新、再重装的影响，确认后才能操作。来源或版本不明保留原样。非兼容 Provider 不伪造能力。源码补丁按 `../junlin-check-patches/SKILL.md` 先查原生替代，再逐项判断。校验不通过时给出最小移植方案，不绕过哈希或直接改安装目录。
5. 回退只对我指定的模块执行 `node sync.mjs --rollback 模块名`，先确认存在可用回退记录，不能整份恢复过期设置。保留另一模块仍依赖的共享文件。如模块没有回退入口或本地内容已改，停止并说明差异。

## 验证和交付

重跑所选模块预览和只读审计。在配置仓运行 `node --test test.mjs *.test.mjs`；按 README 补充可用的离线夹具。涉及 Footer 时保留外部插件配色、Live → Average 和 Context 价档提醒，用模拟数据核对缓存 0/79/80%、额度 20/50%、生成结束的 avg 和实际分档前后。新开隔离 Pi 实例，确认 `activate_fusion`、`bg_result`、`get_goal`、`create_goal` 和普通后台工具可用，冷启动时完整工具未提前上架，命令无重复；已有目标、过滤和不兼容回退要分别解释。不为测试启动 Fusion 任务。只有另行明确授权才运行真实 API 对照；前缀回放不能替代服务端 `cacheRead`。

逐项报告改动、跳过或阻塞原因、验证范围、本机备份和回退方法。改动扩展、工具描述或投影规则后重启 Pi 并开新会话，不在工作中的会话热切换。不要把“文件存在”说成“已加载”，也不要把“跳过”算作测试通过。
