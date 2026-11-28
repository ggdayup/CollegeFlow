# 05 — API Contracts

> Route reference for all Express BFF endpoints. Grouped by domain.

## Auth Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/auth/me` | Session required | Return current user profile (enriched from Prisma) |
| `POST` | `/api/auth/sign-up/email` | None | Register with email + password |
| `POST` | `/api/auth/sign-in/email` | None | Login, returns session cookie |
| `POST` | `/api/auth/sign-out` | Session | Invalidate session |
| `GET` | `/api/auth/verify-status` | Session | Check email verification status |
| `PATCH` | `/api/auth/resend-verification` | Session | Resend verification email |
| `POST` | `/api/auth/verify-email` | None | Verify email with token |

All auth routes (except `/me`) are handled by Better Auth's HTTP handler. The `/me` endpoint enriches Better Auth session data with Prisma User fields.

## User Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/users/:email` | None | Get user by email (deprecated, public) |
| `GET` | `/api/users/me` | Session | Get current user profile |
| `PATCH` | `/api/users/me` | Session | Update profile fields (name, userType, schoolName, etc.) |
| `PATCH` | `/api/users/me/password` | Session | Change password via Better Auth |
| `DELETE` | `/api/users/me` | Session | Delete account |
| `GET` | `/api/users/me/saved-items` | Session | List saved universities/majors |
| `DELETE` | `/api/users/me/saved-items/:id` | Session | Delete saved item |
| `POST` | `/api/users` | None | Register/update user (deprecated) |

## University Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/universities` | None | Get all universities with schools, majors, rankings, IPEDS metrics |

Returns rich university data including hand-crafted metadata for 16 premium universities and DB data for the rest.

## Counselor Routes

| Method | Path | Auth | userType | Description |
|--------|------|------|----------|-------------|
| `POST` | `/api/counselor/invite` | Required | COUNSELOR | Invite student by email, creates StudentWorkspace + invite token |
| `GET` | `/api/counselor/students` | Required | COUNSELOR | List all invited students with status |
| `GET` | `/api/counselor/student/:workspaceId` | Required | COUNSELOR | Get complete workspace details for a specific student |
| `GET` | `/api/counselor/workspace/limits` | Required | COUNSELOR | Get current student count vs tier limit |
| `POST` | `/api/counselor/note` | Required | COUNSELOR | Create counselor note for a workspace |
| `GET` | `/api/counselor/notes/:workspaceId` | Required | COUNSELOR | List notes for a workspace |

### Invite Response
```json
{ "workspaceId": "uuid", "inviteToken": "hex", "inviteLink": "http://localhost:38030/join?token=..." }
```

### Student Limit Exceeded (403)
```json
{ "error": "STUDENT_LIMIT_EXCEEDED", "current": 3, "limit": 3, "upgradeTo": "COUNSELOR" }
```

### Workspace Limits Response
```json
{ "currentStudents": 2, "maxStudents": 3, "tier": "FREE", "canInviteMore": true }
```
- `maxStudents: -1` indicates unlimited (PRO/ADMIN tiers)

### Students List Response
```json
{ "students": [{ "workspaceId": "...", "email": "...", "inviteAccepted": true, "profileComplete": true, "lastComparisonAt": "..." }] }
```

## Student Routes

| Method | Path | Auth | userType | Description |
|--------|------|------|----------|-------------|
| `GET` | `/api/student/invite/:token` | None | — | Check invite token validity |
| `POST` | `/api/student/invite/:token/accept` | Required | — | Accept invite, link student to workspace |
| `GET` | `/api/student/profile` | Required | STUDENT | Get decision profile + completeness score |
| `POST` | `/api/student/profile` | Required | STUDENT | Update decision profile + weights |
| `GET` | `/api/student/workspace` | Required | STUDENT | Get workspace + counselor info |

### Profile Response
```json
{
  "profile": { "gpa": 3.75, "satScore": 1400, "annualBudgetMin": 30000, "annualBudgetMax": 60000, "interestAreas": ["stem"], "weights": { "salary": 0.3, "prestige": 0.2, "cost": 0.3, "fit": 0.2 } },
  "completeness": 100
}
```

## Comparison Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/api/comparison` | Required | Create comparison session (2-4 universities). FREE tier: max 1 |
| `GET` | `/api/comparison/:sessionId` | Required | Get comparison results with 4 lenses |
| `GET` | `/api/comparison/list` | Required | List all comparison sessions for user |

### Comparison Result Response
```json
{
  "sessionId": "uuid",
  "name": "My Comparison",
  "options": [{
    "universityId": "uuid",
    "universityName": "Harvard University",
    "lenses": {
      "admissions": { "acceptanceRate": 3, "sat25th": 1460, "sat75th": 1580, "confidence": "verified" },
      "outcomes": { "medianSalary2yr": 85000, "medianDebt": 15000, "gradRate": 97, "confidence": "verified" },
      "cost": { "tuitionOutState": 54269, "roomBoard": 19840, "totalCost": 74109, "confidence": "verified" },
      "fit": { "overallScore": 85, "breakdown": { "academic": 90, "financial": 70, "interest": 95 }, "exploration": "GPA above school median" }
    }
  }],
  "tradeoffs": [{ "description": "Significant cost difference", "options": ["Harvard", "State U"] }]
}
```

## Report Routes

| Method | Path | Auth | Entitlement | Description |
|--------|------|------|-------------|-------------|
| `POST` | `/api/report/generate` | Required | PRO+ | Generate PDF report for comparison |
| `GET` | `/api/report/list` | Required | — | List generated reports |

FREE tier receives `403 { error: "UPGRADE_REQUIRED", currentTier: "FREE", requiredTier: "PRO" }`.

Entitlement middleware (`requireEntitlement('PRO')`) enforces this at the route level.

## Admin Routes

All admin routes require `requireAdmin` middleware (`role === 'ADMIN'`).

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/admin/users` | Paginated user list with search/filter |
| `GET` | `/api/admin/users/:id` | Single user details |
| `PATCH` | `/api/admin/users/:id/role` | Change user role |
| `PATCH` | `/api/admin/users/:id/disable` | Toggle account disabled |
| `POST` | `/api/admin/users/:id/reset-password` | Admin password reset |
| `PATCH` | `/api/admin/users/:id/subscription` | Update subscription status |
| `POST` | `/api/admin/users/:id/trial` | Grant 14-day trial |
| `GET` | `/api/admin/users/:id/subscription-history` | Subscription audit log |
| `GET` | `/api/admin/ipeds/candidates` | Institution candidates list |
| `GET` | `/api/admin/ipeds/institution/:unitId` | Full institution audit view |
| `GET` | `/api/admin/ipeds/metrics/:unitId` | Metrics for a unit |
| `GET` | `/api/admin/ipeds/program-fields/:unitId` | Program fields for a unit |
| `GET` | `/api/admin/ipeds/dictionary` | IPEDS metadata dictionary |
| `GET` | `/api/admin/ipeds/release-status` | Release/import status summary |

## Explore Routes (Public, No Login Required)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/explore/universities` | None | Multi-filter, paginated US undergraduate search backed by `UniversityUndergradProfile` (`q` with alias expansion, `country`, `state`, `control`, `cip`, `maxCoa`, `acceptMin/Max`, `satMin/Max`, `onlyRanked`, `sort`, `page`, `pageSize`, plus optional `sat`/`act`/`annualBudgetUsd`/`sensitivity` for inline soft tiering) |
| `GET` | `/api/explore/filters` | None | Real state counts, bilingual 2-digit CIP bachelor major families with institution/completion counts, control counts, dynamic DB-derived `coaOptions` (`{ maxUsd, count }[]`), `summary.coaRange` (`min/p25/p50/p75/p90/max`), `summary.rankRange` (`min/max`), and COA/acceptance percentiles |
| `GET` | `/api/explore/universities/:universityId` | None | Full projected undergraduate profile, all `BACHELOR` IPEDS CIP programs ordered by completions, and CDS 2024–25 highlights when `hasCdsData = true` |
| `POST` | `/api/explore/compare` | None | Stateless comparison for up to 12 `universityIds` returning projected profiles, top 8 bachelor programs per school, and optional soft tier/budget assessments |
| `POST` | `/api/explore/chat` | None | Conversational undergraduate discovery advisor (`mode: 'llm' \| 'guided'`). Accepts `{ messages, currentCriteria?, language? }`, extracts sanitized `ExtractedExploreCriteria`, and verifies live `matchCount` + top 3 `sampleSchools` against PostgreSQL using the shared `/api/explore/universities` filter builder |
| `POST` | `/api/explore/chat/preview` | None | Stateless real-time preview for edited criteria chips. Accepts `{ criteria }` (or a direct `ExtractedExploreCriteria` payload) and returns `{ matchCount, sampleSchools }` using the exact SQL filter semantics of `/api/explore/universities` |
| `POST` | `/api/explore/shortlists/share` | None | Persist a public family shortlist snapshot (up to 15 validated `universityId` entries, manual tiers, notes, optional background) into `SharedShortlistSnapshot` and return `201 { token, sharePath, title, itemCount, createdAt }` |
| `GET` | `/api/explore/shortlists/:token` | None | Atomically increment `viewCount`, hydrate live IPEDS metrics + top 5 bachelor programs per school from PostgreSQL, compute `effectiveTier`, `tierSummary`, and bilingual `balanceHintsZh` / `balanceHintsEn` |

### Shared Family Shortlist (`POST /api/explore/shortlists/share` & `GET /api/explore/shortlists/:token`)
```json
// POST Request
{
  "title": "2026 美本选校家庭讨论单",
  "familySummary": "偏好美东/加州 CS，预算控制在 6.5 万美元内",
  "background": { "sat": 1480, "annualBudgetUsd": 65000, "sensitivity": "BALANCED" },
  "items": [
    { "universityId": "...", "manualTier": "REACH", "note": "CS 强项，冲刺首选" }
  ]
}

// POST Response (201)
{
  "token": "aB3dE5fG7hI",
  "sharePath": "/share/aB3dE5fG7hI",
  "title": "2026 美本选校家庭讨论单",
  "itemCount": 1,
  "createdAt": "2026-11-28T14:00:00.000Z"
}

// GET /api/explore/shortlists/:token Response (200)
{
  "token": "aB3dE5fG7hI",
  "title": "2026 美本选校家庭讨论单",
  "familySummary": "偏好美东/加州 CS，预算控制在 6.5 万美元内",
  "background": { "sat": 1480, "annualBudgetUsd": 65000, "sensitivity": "BALANCED" },
  "items": [{ "...": "ExploreCompareItem (hydrated live from IPEDS)", "manualTier": "REACH", "effectiveTier": "REACH", "note": "CS 强项，冲刺首选" }],
  "tierSummary": { "REACH": 1, "TARGET": 0, "SAFETY": 0, "UNRATED": 0, "total": 1 },
  "balanceHintsZh": [],
  "balanceHintsEn": [],
  "viewCount": 1,
  "createdAt": "2026-11-28T14:00:00.000Z"
}
```

### Discovery Chat Request & Response (`POST /api/explore/chat`)
```json
// Request
{
  "messages": [{ "role": "user", "content": "想读CS，加州或美东，预算6万美元以内，SAT 1450" }],
  "currentCriteria": {},
  "language": "zh"
}

// Response
{
  "reply": "...",
  "suggestedReplies": ["偏好公立还是私立？", "只看 US News 有排名的学校"],
  "extractedCriteria": {
    "cip": "11",
    "states": ["CA", "NY", "MA"],
    "maxCoa": 60000,
    "background": { "sat": 1450, "annualBudgetUsd": 60000 },
    "regionNote": "加州 / 美东"
  },
  "readyToExplore": true,
  "matchCount": 42,
  "sampleSchools": [
    { "universityId": "...", "nameEn": "...", "nameZh": "...", "state": "CA", "rankingUsNews": 15 }
  ],
  "mode": "llm",
  "model": "ggdayup/free/good"
}
```

## IPEDS Public Routes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/ipeds/university/:universityId` | None | Public metrics, bachelor programs, university metadata, and projected `UniversityUndergradProfile` summary |

## Proxy Route

| Method | Path | Description |
|--------|------|-------------|
| `*` | `/api/proxy/*` | Proxy to FastAPI Python services (`expressProxyMiddleware`) |

## Standard Error Format

```json
{ "error": "ERROR_CODE" }
// or with details:
{ "error": "VALIDATION_ERROR", "details": [{ "path": "...", "message": "..." }] }
```

| Status | Error Code | Meaning |
|--------|-----------|---------|
| 400 | `VALIDATION_ERROR` | Input validation failed (Zod) |
| 401 | `UNAUTHORIZED` / `Not authenticated` | No valid session |
| 403 | `COUNSELOR_ACCESS_REQUIRED` / `STUDENT_ACCESS_REQUIRED` | Wrong userType |
| 403 | `UPGRADE_REQUIRED` | Insufficient entitlement tier |
| 404 | `NOT_FOUND` | Resource not found |
| 422 | `COMPARISON_LIMIT` | Business rule violation |

## BFF Proxy Contract

```
Browser → Vite (:38030) → /api/* → BFF (:38090)
BFF → /api/proxy/* → FastAPI (:38080)
```

The BFF proxies `/api/proxy/*` to the FastAPI data pipeline via `expressProxyMiddleware`. See `src/utils/apiProxy.ts` for caching and gateway logic.

## Related ADRs

- [ADR-003](../adr/ADR-003-vite-middleware-vs-reusable-bff.md) — BFF architecture
- [ADR-004](../adr/ADR-004-saas-entitlement-boundary.md) — Entitlement gating
