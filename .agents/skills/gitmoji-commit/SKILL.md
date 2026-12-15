---
name: gitmoji-commit
description: 审查本仓任务范围内的改动，按 Gitmoji 文本 code 和中文摘要提交，在获得授权后普通推送。
---

# Gitmoji 提交规范

## 选择要提交的改动

1. 检查目标 checkout、分支、remote 与[发布规则](../../../AGENTS.md#提交与发布)，运行 `git status --short`、`git diff`、`git diff --cached` 区分本次改动与暂存区已有内容。
2. 暂存区为空时用 `git add -- <paths>`（同文件混有无关改动时用 `git add -p`），提交前通读暂存 diff。
3. 暂存区已有无关改动时保留不动：先按精确路径暂存新增文件，复核 `git diff HEAD -- <paths>`，再用 `git commit --only -m "…" -- <paths>` 仅提交目标路径；若同文件内混有无关已暂存 hunk，动前先确认拆分意图。

## 校验、编写并发布提交

提交前用 `python3 scripts/check_text_conventions.py commit-msg --repo main ":sparkles: feat(pi): 支持按需同步插件"` 校验标题。使用 Gitmoji 文本 code，不使用 Unicode 表情。推送前检查没有凭据、绝对路径、私有配置和会话数据。需要用户授权才能推送，禁止擅自改写已发布历史。

## 常用 Gitmoji Code

| Code | 说明 |
| :--- | :--- |
| `:sparkles:` | 新功能 |
| `:bug:` | 修 bug |
| `:recycle:` | 重构 |
| `:zap:` | 性能优化 |
| `:memo:` | 文档 |
| `:white_check_mark:` | 测试 |
| `:wrench:` | 配置文件 |
| `:hammer:` | 开发脚本 |
| `:fire:` | 移除代码/文件 |
| `:truck:` | 移动/重命名资源 |
| `:twisted_rightwards_arrows:` | 合并分支 |
| `:rewind:` | 回滚 |
| `:construction:` | WIP |
| `:package:` | 编译产物/依赖包 |
| `:robot:` | （本仓扩展）Agent/自动化 |

表外改动查 [references/gitmoji-table.md](references/gitmoji-table.md)。
