# AGENTS.md — Yaniv Editor AI 工程规范

本仓库是 `@yanivjs/yaniv-editor`（自研 Vue 3 + Tiptap 3 富文本编辑器组件库，MIT 协议，包管理器固定为 `pnpm`）。所有对话、思考推理、代码注释与文档更新请统一使用**简体中文**。

## 1. 必读权威文档（动工前先读）

1. [`./ARCHITECTURE.md`](./ARCHITECTURE.md) — 唯一架构分层规范与 **80 条强约束架构不变量**。代码与文档冲突时以真实源码为准并立即同步回改文档；任何结构性变更不得破坏既有不变量。
2. [`./HANDOFF.md`](./HANDOFF.md) — 历史根因排障方法论、高频踩坑记录与“静态架构护栏 + 正反变异自检”规范。
3. [`./PLAN-v0.4.0.md`](./PLAN-v0.4.0.md) — `v0.4.0` 近期架构升级定稿实施方案（无头 UI 去 Antd、同构零内核展示层 `/content`、受控表单与 Inline 评论闭环）。
4. [`./OPTIMIZATION-ROADMAP.md`](./OPTIMIZATION-ROADMAP.md) — 全景架构技术债总账、`v0.5+` 演进路线图，以及 **第 5 节 `v0.5.2` 节点真实项目 ROI 审核意见与后续取舍指南（规划或提议 `v0.6+` 工作前必读）**。

## 2. 跨目录只读参考与协议红线

- 上级目录 `../openSourceDemo/` 存放 9 个开源参考项目（导航见 `../openSourceDemo/README.md`），**严格只读**：禁止修改其任何文件或在其内执行构建/安装命令，全局搜索时注意与本仓库区分。**禁止再参考 `../openSourceDemo/Tiptap-UI-Kit`**（当前项目早期前身，过于简单），调研直接对标 `BlockNote`、`plate`、`milkdown`、`umo-editor`、`canvas-editor`、`hocuspocus`、`presentation-ai`、`PPTist`。
- **开源许可红线**：本仓库为 **MIT** 协议。参考 `../openSourceDemo/BlockNote/packages/xl-*`（`GPL-3.0`）与 `../openSourceDemo/PPTist`（`AGPL-3.0`）时仅允许借鉴架构思想，**严禁拷贝任何源码**。

## 3. 本机命令与验证门禁

- **Corepack 版本提示**：若本机全局 `pnpm` 版本高于 `package.json` 的 `packageManager` 字段导致 Corepack 拦截，执行 `pnpm` 命令时可附加 `--pm-on-fail=ignore`（例如 `pnpm --pm-on-fail=ignore run verify`），或在升级依赖阶段同步对齐 `packageManager` 字段。
- **常用验证命令**：
  - `pnpm --pm-on-fail=ignore run verify`（依次执行 `vue-tsc` 类型检查、Vitest 覆盖率 ≥80%、ESLint 含 a11y 零告警、Stylelint、Prettier 检查）
  - `pnpm --pm-on-fail=ignore run test:e2e`（Playwright 真实 Chromium E2E，涉及焦点、浮层、选区、几何与 CSS 计算样式必须在此验证，不能仅信 jsdom）
  - `pnpm --pm-on-fail=ignore run build:check`（库构建 + ESM/CJS 双入口导出自检）

## 4. 不可妥协的工程原则

- **长期主流方案优先，先汇报确认再改动**：本仓库是长期演进项目。遇到架构或交互体验问题时，先查阅 `../openSourceDemo/` 主流成熟参考项目（不含 `Tiptap-UI-Kit`）的做法，先回答用户并列出主流方案与权衡，**等用户明确确认是否修改与选型后再动工**；落地时优先走长期治本的主流架构方案，不打权宜补丁。
- **根因修复，删除而非包裹**：遵守 `ARCHITECTURE.md` 重构原则，不留半新半旧兼容薄壳、`@deprecated` 临时适配器、`@ts-ignore`、`skipLibCheck` 或放宽阈值。公开导出变更须同步更新 `src/publicApi.test.ts` 与 `CHANGELOG.md`。
- **护栏正反变异验证**：新增静态护栏测试或修复核心缺陷后，必须做变异验证（故意改坏被测逻辑确认测试转红，恢复后全绿），杜绝恒真假断言。
- **真实业务 ROI 优先，严防过度设计**：`v0.5.2` 已覆盖绝大多数业务所需的核心富文本、Office/WPS 粘贴、长文档增量性能（`G6`）与 AI 能力。启动任何 `v0.6+` 重型能力（如 Document Tool Agent、Yjs 协同）前，先核对 [`./OPTIMIZATION-ROADMAP.md`](./OPTIMIZATION-ROADMAP.md) 第 5 节触发条件，避免无业务刚需时盲目加码架构复杂度。
