# Agent工作台（`orca-agent-workbench`）

面向 [Orca](https://github.com/stablyai/orca) 的右侧边栏插件，**纯本地优先、无第三方私有服务器依赖**。自动探测本机已安装的 AI Agent 与真实可用模型，集成了**多 Agent 任务拆分**、**挂载提示词**、**跨端 Skill 管家**与**本地规则库**，将高频协作与规范流程整理为一键可复制的会话指令。

## 核心功能

### 1. Agent工作台（派活与提示词）
- **项目架构初始化**：适用于全新空项目，一键复制初始化指令，引导 AI 补齐项目规则与交接文档骨架。
- **开局通用提示词**：适用于已有规范与交接文档的项目，自动拼接在「规则库」中开启挂载的规则正文，让新会话开局即对齐上下文与工作边界。
- **挂载提示词**：可维护常用的固定指令卡片库（内置常用工程自检模板），支持悬停预览、弹窗编辑、双击改名与一键复制。
- **多 Agent 任务拆分**：实时扫描本机已安装的 Agent CLI 与可用模型，内置 **省钱均衡 / 高配冲刺 / 极省 Token** 三套分工方案（覆盖复杂任务、核心开发、局部实现、普通检索与**视频生成** 5 类角色），也支持新增自定义任务角色，一键生成并复制「多 Agent 协作指令」。
- **挂载 Skill**：从本机已安装的 Skill 中挑选常用项挂载为开关，勾选本次任务需要的 Skill 后，一键复制调用清单。

### 2. Skill 管家（跨端技能管理）
- **多端自动扫描**：自动探测本机多个 Agent 工具的技能目录，包括 `Agents 通用`、`Codex`、`Claude`、`WorkBuddy`、`OpenCode`、`Gemini`、`Cursor`、`Windsurf`、`Antigravity` 等，并支持按需屏蔽指定目录。
- **分类筛选与状态统计**：支持按「全部 / 待更新 / 第三方 / 内置 / 长期未用 / 有遗漏 / GitHub」快速筛选查看。
- **一键全端补齐**：发现某个 Skill 仅存在于部分端时，可一键同步补齐到其他已启用的本地 Agent 目录。
- **多方式导入与更新**：支持粘贴 GitHub 仓库链接 / `.zip` 下载链接导入，或直接将本地 `SKILL.md` / `.zip` 文件拖入面板导入；支持直连 GitHub 检测远端最新 Commit SHA 并一键更新。

### 3. 规则库（本地规范沉淀）
- 支持在线新建、编辑规则，或批量导入 / 拖拽本地 `.md` 规范文件。
- 区分 **总规则（跨项目通用）** 与 **项目规则（子项目专属）**。
- 开启任意规则的挂载开关后，回到第一页点击 **「开局通用提示词」** 时会自动将其正文附带拼入。

## 安装方式

### 从 GitHub 直接安装（推荐）

在终端中执行：

```powershell
orca plugin install https://github.com/Davidypy/orca-agent-workbench
```

首次安装会显示插件权限清单与授权指纹（Fingerprint），确认后按终端提示附带 `--approve <fingerprint>` 再次执行即可完成安装。

安装完成后，可在 Orca 右侧边栏点击 **「Agent工作台」**（积木图标）打开，或运行命令打开：

```powershell
orca plugin open Davidypy.agent-workbench
```

### 日常管理命令

```powershell
# 更新插件
orca plugin update Davidypy.agent-workbench

# 查看运行日志
orca plugin logs Davidypy.agent-workbench

# 重启插件进程
orca plugin restart Davidypy.agent-workbench

# 卸载插件
orca plugin uninstall Davidypy.agent-workbench
```

### 本地开发与校验

```powershell
git clone https://github.com/Davidypy/orca-agent-workbench.git
cd orca-agent-workbench

# 校验插件清单与代码
orca plugin validate .
orca plugin check .

# 以开发模式加载到 Orca
orca plugin dev load .
```

## 权限与隐私说明

本插件声明了以下两项 Orca 权限：

- **`trusted-worker`**：在本地独立 Node.js 进程中运行，用于扫描本机已安装的 Agent CLI、读写本地各端 Skill 目录、直连 GitHub API 检查/拉取 Skill 更新，以及调用系统剪贴板。
- **`storage:own`**：仅在插件专属本地存储目录中保存你的提示词、多 Agent 分工配置、屏蔽目录与规则库数据。

本插件**不连接任何第三方私人后端服务**，**不上传任何本地规则或提示词数据**，所有联网请求仅发生在用户主动触发 GitHub Skill 导入或版本更新检测时。

## 目录结构

```text
orca-agent-workbench/
├── orca-plugin.json   # Orca 插件清单（Manifest v2）
├── tsconfig.json      # TypeScript 配置
├── LICENSE            # MIT 开源协议
├── README.md          # 说明文档
└── src/
    ├── protocol.ts    # Worker 与 Panel 间的 RPC 协议定义
    ├── worker.ts      # 后端逻辑（Agent 探测、Skill 扫描/同步/更新、本地存储）
    ├── panel.html     # 右侧边栏三标签页界面结构
    ├── panel.css      # 界面样式（自适应 Orca 深色/浅色主题）
    └── panel.js       # 前端交互与状态管理
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
