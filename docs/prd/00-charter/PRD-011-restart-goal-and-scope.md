# PRD-011: Restart Goal & Scope (Nov 2026)

Status: Active (Confirmed via Goal Clarification on 2026-11-28)

## Depends On

- [PRD-002: Data Trust and Citation Principles](PRD-002-data-trust-and-citation-principles.md)
- [PRD-010: Product Charter](PRD-010-product-charter.md)

## Goal Brief

- **True End Goal (1 Sentence)**: 让首批真实使用者（创始人/家人，以及身边一两位真实升学顾问或家庭）无论是否填写完整学生背景，都能自由探索本科院校，并在 30 分钟内基于可溯源权威数据，筛出一份可直接用于家庭讨论的冲刺/匹配/保底（Reach/Target/Safety）选校名单。
- **Primary Value Driver**: Experience / Time（大幅缩短跨国本科选校的信息搜集与核对耗时，用可溯源真实数据替代碎片榜单、AI 幻觉与手工 Excel，降低选校决策风险）。
- **Target Initial Users**:
  1. 创始人与家人（首批自用与高频迭代验证）。
  2. 身边 1–2 位真实升学顾问或升学家庭（真实场景打穿）。

## Core Product Rules (Restart Baseline)

1. **零门槛自由探索（No Background Gate）**:
   - 不得把「填完完整学生背景（GPA/标化/预算/活动）」设为进入选校或查看学校数据的前置门槛。
   - 用户在 **零背景** 状态下即可自由浏览、搜索、筛选和横向对比学校与专业。
   - 当用户愿意补充 **部分或完整背景** 时，系统渐进式叠加个性化匹配与冲刺/匹配/保底（Reach/Target/Safety）分档建议，而不是强迫先走完冗长表单。
2. **30 分钟产出可讨论的选校单**:
   - 核心闭环聚焦于：`自由探索 -> 收藏/加入候选 ->（可选）叠加背景分档 -> 输出带数据依据的 Reach/Target/Safety 选校单 -> 直接分享或展示给家人讨论`。
   - 选校单中每所学校的录取参考线、专业亮点、费用与分档依据均须可追溯到权威来源，缺失字段诚实标注，绝不编造。

## Phased Regional Scope (Undergraduate Only)

目标覆盖 **美、英、港、新、澳、加** 六地本科，按数据基础成熟度分批推进：

- **Phase 1 — 美国本科优先（US Undergrad First）**:
  - 复用现有 PostgreSQL 中的 IPEDS、CDS、College Scorecard 与 U.S. News 底座，率先跑通「零门槛自由探索 + 可选背景分档 + 30 分钟可讨论选校单」完整体验闭环。
- **Phase 2 — 英 / 港 / 新 / 澳 / 加本科分批扩展**:
  - 优先覆盖家庭高频目标院校核心库（英国罗素/Top 30、香港八大、新加坡核心公立、澳洲八大、加拿大 Top 15–20），补齐统一可比口径的官方录取要求（A-Level / IB / AP / 高考 / 语言）、学费与核心专业强项。

## Observable Success Metrics

- 至少 2–3 个真实使用场景（自用/家人 + 1–2 位真实顾问或家庭）能在 30 分钟内完成选校探索，并产出一份最终认可、可直接用于家庭讨论的 Reach/Target/Safety 名单。
- 用户在未填写任何个人背景的情况下，即可顺畅完成学校浏览、筛选与基础对比，无强制表单阻断。
- 选校单中所有关键录取、排名、费用与结果指标 100% 带有权威来源标识，零编造数据。

## Explicit Non-Goals (Frozen in Restart Phase)

以下模块在现阶段**显式冻结**，待上述核心选校闭环在真实场景验证后再决定是否解冻：

- 商业化付费墙、Stripe 支付接入、订阅分档权限拦截。
- 顾问分销归因、机构嵌套分账、多租户顾问 CRM 运营后台。
- 全校课程大纲与先修课深度爬虫（FastAPI 课程解析管线）。
- 研究生（硕士/博士）申请、网申提交系统、黑盒录取概率预测。

## Relationship to Earlier PRDs

本文件覆盖 [MVP-SCOPE.md](../MVP-SCOPE.md)（2026-05-27 的旧版顾问付费 SaaS 假设），作为 2026-11 重启阶段的产品最高优先级边界。既有数据真实性原则（[PRD-002](PRD-002-data-trust-and-citation-principles.md)）与底层数据资产契约（`10-data-assets/`）继续有效。
