请帮我把这台机器的 Pi 配成适合它用途的版本。这个目录是偏好清单，不是需要完整覆盖的镜像。

1. 先读同目录 README.md、inventory.json、sync.mjs 和 plugins.mjs，检查需要的配置。运行 `node check.mjs`、`node plugins.mjs` 查看参考清单和补丁状态。确认目标是本机还是某个 WSL，检查 Pi 版本、agent 目录、全局与项目插件、主题、已有 Footer 和特殊工具策略。不要读取、打印或迁移认证文件。进入本目录运行 `node sync.mjs`，只预览。
2. 告诉我哪些已经一致、哪些建议装、哪些会冲突。一次问清这台机器的用途和我想同步的模块，等我确认再动手。允许只装部分插件，或保留本机某些配置。不要自动降级、卸载、修改其他电脑或发布到 GitHub。
3. 按需用 `pi install <清单中的来源>` 安装缺少的插件，不要把项目包全局化。共享 Skills 按来源选装，私有项先问我，插件自带的不要重复安装。基准版本见 README。按我选择逐个执行 `node sync.mjs --apply 模块名`。如果只要部分键，直接精确合并，不要全量套用。保留现有 Provider、模型、其他插件和工具。Codemode 要默认可用而非 only；Long Context 要在支持的模型上默认启用，和隐藏 Footer 标记是两件事。不要为了查额度而自动登录；同账号、同 workspace 未确认就跳过 usage。
4. `name`、`todo`、`compact` 分别通过 `node plugins.mjs --apply 模块名` 处理，CC Style 用 `node sync.mjs --apply footer`。先看 `patches/`，检查当前版本是否已经解决了相应问题。只对兼容版本应用未包含的改动。若 `footer` 校验不通过，不要绕过哈希强行覆盖，说明差异并给出最小移植方案。外部插件颜色、Live → Average、Context 价档提醒都要保留，除非我明确不需要。
5. 重跑预览，检查配置和插件加载。用模拟数据测缓存 0/79/80%、额度 20/50%、生成结束的 avg 和实际价档阈值前后，不要为测试发超长付费请求。提示我 `/reload` 或重启，列出改动、跳过项与未验证项。不要把文件写入成功当成运行时验证。
