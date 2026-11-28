# PRD-403: 家庭讨论只读选校分享页 (`/share/:token`)

Status: Active (Phase 1 Step 4 under PRD-011)

## Depends On

- [PRD-011: Restart Goal & Scope](../00-charter/PRD-011-restart-goal-and-scope.md)
- [PRD-002: Data Trust and Citation Principles](../00-charter/PRD-002-data-trust-and-citation-principles.md)

## Goal

完成 Phase 1「30 分钟产出可直接用于家庭讨论的冲刺/匹配/保底选校名单」闭环的最后一环：学生或顾问在本地整理好选校单后，无需注册登录即可一键生成持久化的只读分享链接（`/share/:token`），发送给父母或家人直接在电脑或手机浏览器里查看梯度结构、权威数据、费用对比和家庭备注，并支持打印导出或一键导入本地继续微调。

## Core Product Rules

1. **免登录一键生成与查看**：
   - 选校单抽屉与横向对比页均提供「分享给家人讨论」入口，支持自定义清单标题、简短讨论说明，以及由用户自主决定是否附带参考背景（SAT/ACT 与年度预算）。
   - 家人打开 `/share/:token` 无需注册、无需登录，不展示复杂筛选表或注册拦截弹窗。
2. **服务端权威数据实时回填（零编造防篡改）**：
   - 快照只持久化用户的学校选择、手动分档与家庭讨论备注，绝不信任前端传入的录取率、排名或费用数字。
   - 读取 `/share/:token` 时，后端必须实时关联 PostgreSQL `UniversityUndergradProfile` 与 `InstitutionProgramField` 回填 IPEDS 2024–25 权威指标与来源标识，并实时计算分档与预算契合度。
3. **家庭讨论友好呈现**：
   - 顶部呈现冲刺 / 匹配 / 保底（Reach / Target / Safety）梯度分布与合理性提醒（如缺少保底校、超预算提示）。
   - 主体同时提供「按梯队分组的清晰学校卡片（含家庭备注与分档依据）」与「一屏横向对比总表」，并兼容 `@media print` 清晰打印/导出 PDF。
   - 提供「导入到我的选校单继续调整」按钮，允许家人或顾问在不改动原快照的前提下基于该清单继续协作。
   - 页面不放置任何外部大学或榜单跳转链接（延续 PRD-002）。
