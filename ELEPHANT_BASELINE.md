# ELEPHANT_BASELINE.md — SmartCRM (`SB_CRM`) Architectural Baseline

> **Mode:** Read-only discovery (Elephant-Goldfish Model baseline)  
> **Snapshot Commit:** `e43afd9df0b541a41aca55b2db460b64f38b0b64`  
> **Captured:** 2026-12-10  
> **Working Tree Note:** 6 modified files + 1 untracked file (`former-employee-badge.tsx`) pre-existed in git status and were left untouched. No existing source files were modified.

---

## 1. Tech Stack, Entry Points & Folder Structure

### 1.1 Tech Stack

| Layer | Technology / Package | Version / Configuration | Evidence |
|---|---|---|---|
| **Framework** | Next.js (App Router, Turbopack) | `16.2.10`, `output: "standalone"` | `package.json`, `next.config.ts` |
| **UI Runtime** | React / React DOM | `19.2.4` | `package.json` |
| **Language** | TypeScript (`strict: true`) | `^5`, aliases `@/*`, `@src/*` -> `./src/*` | `tsconfig.json` |
| **Styling & UI** | Tailwind CSS v4, `@tailwindcss/postcss`, `lucide-react`, `@tanstack/react-table` | Tailwind `^4`, Lucide `^1.23.0`, TanStack Table `^8.21.3` | `package.json` |
| **Database & ORM** | PostgreSQL (`postgres:16-alpine` / Neon), Prisma + `@prisma/adapter-pg` + `pg` | Prisma `^7.9.0`, `pg` `^8.22.0`; client output `src/generated/prisma` | `prisma.config.ts`, `prisma/schema.prisma`, `src/lib/prisma.ts`, `docker-compose.yml` |
| **Authentication** | Auth.js / `next-auth` (JWT-only, Azure AD / Entra ID) + `jose` (JWKS) | `next-auth ^5.0.0-beta.32` | `src/lib/auth.ts`, `src/app/api/auth/teams-sso/route.ts` |
| **Background Jobs** | Inngest + HTTP Cron routes | `inngest ^4.26.0` | `src/inngest/client.ts`, `src/inngest/functions.ts`, `src/app/api/cron/*` |
| **AI / LLM** | Anthropic SDK (primary) + OpenAI-compatible `fetch` | `@anthropic-ai/sdk ^0.135.0` (default `claude-haiku-5-5`) | `src/lib/ai/llm-client.ts`, `src/lib/ai/openai-json.ts` |
| **Blob / Document Processing** | `@vercel/blob`, SharePoint Online (Graph), `docx`, `pdf-lib`, `unpdf`, `jszip` | `@vercel/blob ^2.8.2` | `package.json`, `src/app/api/crm/intake/card/scan/route.ts` |
| **Observability** | Sentry Next.js (`withSentryConfig`, `/monitoring` tunnel) | `@sentry/nextjs ^11.8.0` | `next.config.ts`, `src/instrumentation.ts`, `src/instrumentation-client.ts`, `sentry.*.config.ts` |
| **Testing & Quality** | Playwright E2E, ESLint 9, Husky + `lint-staged`, Knip, custom hillclimb harness | `@playwright/test ^1.65.2`, `knip ^6.42.1` | `package.json`, `playwright.config.ts`, `tests/e2e/`, `scripts/crm-hillclimb.ts` |
| **Deployment** | Vercel + Docker multi-stage standalone (`node:20-alpine`) | `Dockerfile`, `docker-compose.yml`, `vercel.json` | `Dockerfile`, `docker-compose.yml` |

### 1.2 Entry Points

| Entry Point | File | Role |
|---|---|---|
| **Request / Auth Edge Gate** | `src/middleware.ts` | Enforces Auth.js JWT on pages & `/api/*`, strips/rewrites `x-smartcrm-role`, handles Outlook session header injection, redirects non-canonical `*.vercel.app` hosts to `SMARTCRM_PRODUCTION_ORIGIN`, returns `410` for legacy `/static/*`. |
| **Server / Edge Instrumentation** | `src/instrumentation.ts` | Loads `sentry.server.config.ts` (Node) or `sentry.edge.config.ts` (Edge); exports `onRequestError`. |
| **Client Instrumentation** | `src/instrumentation-client.ts` | Initializes browser Sentry and exports `onRouterTransitionStart`. |
| **Root Layout & Providers** | `src/app/layout.tsx`, `src/components/providers/root-providers.tsx` | Server-resolves `auth()` session, injects inline theme boot + Outlook History API polyfill scripts, mounts full provider stack (`ThemeProvider`, `SessionProvider`, `AuthProvider`, `SmartAssistProvider`, `UniversalSearchProvider`, `RegionalFormatProvider`) or lite shell for `/auth/*`, `/outlook-addin`, `/outlook/*`. |
| **Primary Web Landing ("Today")** | `src/app/page.tsx` | `force-dynamic` (`revalidate = 0`) RSC orchestrating 6 timeout-bounded parallel feeds (`readLiveFocusContext`, `readLiveSmartDocsLibrary`, `listPendingTenders`, inbound mail, filing gaps, correspondence) into `DashboardShell`. |
| **App Router Pages (54 `page.tsx`)** | `src/app/**/page.tsx` | Core CRM (`/companies`, `/contacts`, `/opportunities`, `/deals` [redirects to `/opportunities`], `/projects`, `/activities`, `/calendar`, `/mail`, `/smartdocs`, `/documents`, `/document-sets`, `/knowledge`, `/attention`, `/intelligence`, `/analytics`, `/revenue`, `/inventory`, `/conversions`, `/prospecting`, `/growth/*`, `/workflows`, `/team`, `/scan`, `/crm/intake`), Admin (`/administration/*`), Auth (`/auth/signin`), Public booking (`/meet/[token]`), M365 hosts (`/outlook/*`, `/outlook-addin`, `/teams/*`, `/m365-preview`). |
| **REST / RPC API Surface (163 `route.ts`)** | `src/app/api/**/route.ts` | Entity CRUD, M365 Graph/Outlook/Teams adapters, SmartAssist/AI endpoints, Discovery & Registry lookup, Tenders & Market Facts, SmartDocs chunked uploads, Administration, Health (`/api/health`), Cron (`/api/cron/*`), Inngest (`/api/inngest`). |
| **Background Worker Endpoint** | `src/app/api/inngest/route.ts` -> `src/inngest/functions.ts` | Serves `crmBackgroundHealthcheck` and `marketWatchWeekly` (cron `15 6 * * 1` + event `crm/market-watch.requested`). |
| **M365 Add-in / App Manifests** | `outlook/relationship-card/manifest.xml`, `teams/` | Office Add-in XML manifest for Outlook task panes and Teams app assets. |

### 1.3 Folder Structure

```text
SB_CRM/
├── prisma/                       # PostgreSQL schema (1,203 lines, 34 models, 20 enums), seed.ts, 46 migrations
├── docs/                         # Canonical Feature Specs (FS-001..FS-022) & Architecture Decisions (AD-001)
├── outlook/                      # Outlook Relationship Card add-in manifest & validation report
├── teams/                        # Microsoft Teams app icons & documentation
├── scripts/                      # Operational & evaluation scripts (e.g., crm-hillclimb.ts)
├── tests/ & e2e/                 # Playwright E2E suites (health-and-auth, workspaces)
├── public/                       # Static web assets
├── .cursor/ .claude/ .agents/    # Workspace rules & duplicated agent skill directories
└── src/ (1,324 files)
    ├── middleware.ts             # Global request/auth middleware
    ├── instrumentation*.ts       # Sentry Node/Edge/Client hooks
    ├── app/ (239 files)          # Next.js App Router: 54 pages + 163 API route handlers
    ├── components/ (451 files)   # Domain UI modules (opportunity 56, m365 41, ui 34, activities 32, company-360 31, project 26, companies 25, contacts 23, layout 23, smartdocs 21, administration 20, ...)
    ├── lib/ (480 files)          # Domain engines, Prisma mappers/loaders, JSON fallback DBs, M365 (53), integrations (23), smartassist (15), ai (14), tenders (12), discovery (10), duplicate-management (8), security (6), notifications (6), market-watchers (4)
    ├── services/sharepoint/ (44) # Repository/Service abstraction (Local*Repository, GraphListRepository, Browser HTTP facade)
    ├── types/ (73 files)         # Shared domain DTOs & TypeScript contracts
    ├── generated/prisma/ (21)    # Generated Prisma Client + WASM runtime
    ├── data/ (7 files)           # Static/seed datasets & local JSON stores
    ├── hooks/ (5 files)          # Custom React hooks (e.g., use-workspace-filter-bridge)
    ├── context/ (4 files)        # React contexts (auth, smart-assist, universal-search, theme)
    └── inngest/ (2 files)        # Inngest client & durable workflow definitions
```

---

## 2. Core Data Flows, State Management & External APIs

### 2.1 Core Data Flows

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Browser / Outlook Add-in / Teams Tab                                         │
│   RSC Hydration (force-dynamic)  │  Client fetch() via BrowserSharePointSvc  │
└──────────────────┬───────────────┴────────────────────┬──────────────────────┘
                   ▼                                    ▼
┌─────────────────────────────────┐  ┌─────────────────────────────────────────┐
│ Server Pages (src/app/*/page)   │  │ API Routes (src/app/api/**/route.ts)    │
│  └─ src/lib/prisma-data.ts      │  │  ├─ getServerSharePointServices()       │
│     (timeout-bounded loaders)   │  │  │   ├─ Local*Repository (default)      │
│                                 │  │  │   │   ├─ Prisma Registry (primary)   │
│                                 │  │  │   │   └─ pipeline-db.ts JSON fallback│
│                                 │  │  │   └─ GraphListRepository (opt-in)    │
│                                 │  │  └─ Direct Prisma (opportunities,       │
│                                 │  │     projects, activities, m365, ai, ...)│
└──────────────────┬──────────────┘  └──────────────────┬──────────────────────┘
                   └──────────────────┬─────────────────┘
                                      ▼
    ┌────────────────────────────────────────────────────────────────────┐
    │ Persistence & External Systems                                     │
    │  • PostgreSQL (PrismaPg, 34 models)   • Local/tmp JSON files       │
    │  • Microsoft Graph (Mail/Cal/SP/Teams)• Anthropic & OpenAI APIs    │
    │  • 17 EU Registries + VIES + GLEIF    • TED/SAM/Doffin/Mercell     │
    │  • Vercel Blob (card scans)           • Inngest & Sentry           │
    └────────────────────────────────────────────────────────────────────┘
```

1. **Workspace Read Flow (SSR):** Pages like `src/app/page.tsx` call `readLiveFocusContext()`, `readLiveSmartDocsLibrary()`, and correspondence/tender loaders in parallel with per-feed timeouts (`4s`–`8s`). `src/lib/prisma-data.ts` reads PostgreSQL via Prisma (`withPrismaRetry`) and falls back to `src/lib/pipeline-db.ts` only when `shouldFallbackToJsonPortfolio()` is true (`NODE_ENV !== "production"` or no `DATABASE_URL`/`DIRECT_URL`).
2. **Entity Mutation Flow:** Client shells invoke `src/services/sharepoint/browser/index.ts` (`HttpSharePointEntityService`) -> `/api/{companies,contacts,deals,raw-materials,activities}` -> `src/services/sharepoint/factory.ts` (`Local*Repository` unless `SHAREPOINT_LISTS_TRANSPORT=graph`). Mutations write to Prisma registries (`company-registry.ts`, `contact-registry.ts`, `activity-store.ts`, `project-db.ts`) or `pipeline-db.ts`, emit best-effort `logAuditEvent()`, and call `revalidatePath()`.
3. **M365 Sync & Webhook Flow:** Users connect delegated M365 Graph OAuth via `/api/auth/m365/{login,callback}`; tokens are encrypted (`AES-256-GCM`) into `ExternalIntegration`. Mail delta sync runs on-demand (`/api/m365/mail-sync`) or via Graph change notifications (`/api/m365/graph-webhook`), updating `EmailMessageRecord`, `WebhookSubscription`, and linking calendar events via `ActivityCalendarBinding` (`/api/calendar/links/*`).
4. **AI Extraction & Human-in-the-Loop Flow:** Structured extraction goes through `src/lib/ai/llm-client.ts` (Anthropic tool-use) or `src/lib/ai/openai-json.ts` (OpenAI JSON mode), guarded by `src/lib/ai/token-economy.ts` (exact-match cache + budget gate). Outputs persist as proposals (`KnowledgeProposalRecord`, `MarketFactRecord`, `SmartAssistExploration`) requiring user approval (`/api/ai/proposals/[id]/decision`) rather than auto-mutating CRM entities.
5. **Automated Market & Tender Ingestion:** Inngest `marketWatchWeekly` (`src/inngest/functions.ts`) and `/api/cron/market-watch` scrape 4 Nordic/EU policy pages into `MarketFactRecord`; `/api/cron/tender-ingest` pulls thermal/pyrolysis notices from TED, Doffin, SAM.gov, and Mercell into `Tender`.

### 2.2 State Management

There is no external client state store (no Redux, Zustand, or TanStack Query). State is split across three layers:

- **Server-Rendered Initial Snapshots:** App Router `force-dynamic` pages pass serialized domain arrays into `*Shell` client components; mutations trigger `revalidatePath()` or local component reloads.
- **React Contexts (`src/context/` + `src/components/providers/`):**
  - `AuthProvider` (`src/context/auth-context.tsx`): Wraps NextAuth `useSession()`, plus local UI-only role/company override state (`setRole`, `setCompanyId`).
  - `SmartAssistProvider` (`src/context/smart-assist-context.tsx`): Fetches `/api/smartassist/focus` on mount/refresh (skipped on `/outlook*`), hydrates `CoPilotDismissal` from server, and filters `companies`/`pipelines` client-side by user permissions.
  - `UniversalSearchProvider` (`src/context/universal-search-context.tsx` + `components/search/`): Global command/search index backed by `/api/search/index`.
  - `ThemeProvider` (`src/context/theme-context.tsx`) & `RegionalFormatProvider` (`src/components/providers/regional-format-provider.tsx`).
- **Browser `localStorage` Persistence (15 source files):** Persists UI preferences & view state (theme, regional formatting, recent visits, list columns, saved activity views, collapsible sections, operations shell filters, attention dismissals, portfolio recommendation decisions, event planning state, SmartAssist copilot dismissal cache, and webhook channel UI config).

### 2.3 External APIs & Integrations

| Integration | Purpose | Key Files | Auth / Credentials |
|---|---|---|---|
| **Microsoft Entra ID** | Web OIDC SSO, Teams SSO JWKS verification | `src/lib/auth.ts`, `src/lib/auth-env.ts`, `src/app/api/auth/teams-sso/route.ts` | `AZURE_AD_CLIENT_ID`, `AZURE_AD_CLIENT_SECRET`, `AZURE_AD_TENANT_ID` |
| **Microsoft Graph API** (`graph.microsoft.com/v1.0`) | Mail delta/send, Calendar events, Teams chats/channels, Planner/To Do tasks, SharePoint sites/drives/lists | `src/lib/m365-client.ts`, `src/lib/m365/graph-client.ts`, `src/services/sharepoint/client/` | Delegated OAuth tokens in `ExternalIntegration` (encrypted); app/env token for SharePoint Graph lists |
| **Anthropic API** | Primary structured extraction (meetings, cards, docs, email copilot, deals) | `src/lib/ai/llm-client.ts`, `src/lib/ai/token-economy.ts` | `ANTHROPIC_API_KEY`, `ANTHROPIC_EXTRACT_MODEL`, `ANTHROPIC_MODEL_*` |
| **OpenAI-Compatible API** (`api.openai.com/v1`) | Legacy SmartAssist JSON extractors | `src/lib/ai/openai-json.ts` | `OPENAI_API_KEY`, `OPENAI_BASE_URL` |
| **Public Tender APIs** | TED (`api.ted.europa.eu/v3`), Doffin (`betaapi.doffin.no/public/v2`), SAM.gov (`api.sam.gov/opportunities/v2`), Mercell | `src/lib/tenders/sources/{ted,doffin,sam,mercell}.ts` | TED public; optional API keys for Doffin/SAM/Mercell |
| **European Company Registers (17 + VIES + GLEIF)** | Company registry lookup & enrichment (NO, SE, DK, FI, FR, UK, DE, AT, CH, BE, NL, LU, ES, PT, IT, EE, EU VIES, GLEIF) | `src/lib/integrations/company-registers/adapters/*` | Mix of open APIs & country-specific keys |
| **Authoritative Policy Pages** | Weekly market watcher scraping (`ens.dk`, `climate.ec.europa.eu`, `enova.no`, `vinnova.se`) | `src/lib/market-watchers/{sources,pull,extract}.ts` | Public HTTP GET |
| **Arbitrary Company Websites** | Website discovery crawler (imprint/contact/team scraping) | `src/lib/discovery/website-fetch.ts` | Outbound HTTP `fetch()` |
| **Vercel Blob** | Business card image upload storage | `src/app/api/crm/intake/card/scan/route.ts` | `BLOB_READ_WRITE_TOKEN` |
| **Inngest** | Durable background jobs & cron scheduling | `src/inngest/`, `src/app/api/inngest/route.ts` | `INNGEST_SIGNING_KEY` / `INNGEST_EVENT_KEY` |
| **Sentry** | Error & performance monitoring (`ingest.de.sentry.io`) | `next.config.ts`, `src/instrumentation*.ts`, `sentry.*.config.ts` | Hardcoded DSN + build plugin env |

---

## 3. Authentication, Authorization & Database Boundaries

### 3.1 Authentication Boundaries

1. **Web Application SSO (Auth.js v5 JWT):**
   - Configured in `src/lib/auth.ts` (`authOptions`): `session.strategy = "jwt"`, `maxAge = 8h`, no database adapter.
   - Uses `AzureAD` provider with ID forced to `azure-ad` (`/api/auth/callback/azure-ad`).
   - Deliberately omits Entra `access_token` / `id_token` from the JWT cookie to stay under the 4 KB cookie limit; stores `email`, `name`, `accessRole`, `azureOid`, `azureTenantId`, and `azureAccessTokenExpiresAt`.
   - `src/app/api/azure-start/route.ts` provides a non-307 HTML navigation wrapper to initiate Entra sign-in without triggering CORS failures on Next.js `<Link>` prefetches.
   - `src/middleware.ts` validates the Auth.js JWT via `getToken()` (`secureCookie` derived from HTTPS/prod/Vercel) and returns `401 JSON` for `/api/*` or redirects pages to `/auth/signin`.
2. **Outlook Add-in Dialog Bridge:**
   - `/outlook-addin` and `/outlook/*` bypass `middleware.ts` and render the lite provider shell (`root-providers.tsx`).
   - Authentication completes in an Office Dialog -> `/api/outlook/dialog-bridge/claim` verifies the bridge token, sets an iframe-partitioned Auth.js cookie, and returns `sessionToken`.
   - Subsequent API requests send `sessionToken` in `OUTLOOK_SESSION_HEADER`; `middleware.ts` injects it into `cookie` headers and falls back to `decode()` if `getToken()` misses.
3. **Microsoft Teams SSO:**
   - `/teams/*` pages bypass `middleware.ts`; `/api/auth/teams-sso` verifies the Teams client JWT against Microsoft JWKS (`createRemoteJWKSet` + `jwtVerify` via `jose`) and mints an Auth.js session cookie.
4. **Separate Delegated M365 Graph OAuth:**
   - Independent from login SSO; initiated via `/api/auth/m365/login` -> `/api/auth/m365/callback`.
   - Access/refresh tokens are encrypted with AES-256-GCM (`src/lib/encryption.ts`, `TOKEN_ENCRYPTION_SECRET`, version prefix `enc:v1:`) and stored in `ExternalIntegration`.
5. **Unauthenticated / Machine-to-Machine Bypassed Paths (`src/middleware.ts:67-88, 167-170`):**
   - Excluded via `matcher` or early-return: `/api/auth/*`, `/api/azure-start`, `/api/outlook/dialog-bridge/*`, `/api/inngest`, `/monitoring`, `/api/health`, `/api/cron/*` (guarded by `CRON_SECRET` via `src/lib/cron-auth.ts`), `/api/m365/graph-webhook` (Graph handshake + `clientState`), `/api/public/meeting-slots/*` (unguessable proposal token lookup), `/auth/signin`, `/outlook-addin`, `/outlook/*`, `/teams/*`, `/meet/*`.

### 3.2 Authorization & RBAC Boundaries

- **Two-Tier Role Mapping (`src/lib/security/rbac.ts`):**
  - App-layer `UserRole`: `"superuser" | "admin" -> ADMIN`, `"commercial" -> MANAGER`, `"engineer" | "client_lead" -> REP`.
  - `canAccessResource()` allows `ADMIN` and `MANAGER` unrestricted access to all records; `REP` is scoped to `ownerId === user.id`.
  - Destructive/admin operations require `ADMIN` (`requireAdminRole()` in `src/lib/security/require-admin.ts`).
- **Role Assignment (`src/lib/auth.ts:72-78`, `src/app/api/auth/teams-sso/route.ts:95`):**
  - Strictly email-domain-based at token mint time: `@standard.bio`, `@standardbio.com`, `@standardbio.no`, and `INTERNAL_DOMAINS` receive `"superuser"` (`ADMIN`); all other domains receive `"commercial"` (`MANAGER`).
- **Trusted Role Header Channel (`src/lib/security/trusted-role-header.ts`, `src/lib/api-auth.ts`):**
  - `middleware.ts` deletes any client-supplied `x-smartcrm-role` header and re-applies `token.accessRole ?? "commercial"` after JWT verification.
  - Route handlers read role via `getRequestRole(req)` (header-only, fails closed to `"engineer"`/`REP`), `resolveRequestRole(req)` (header -> `auth()` session fallback -> `"engineer"`), or `requireAdminRole(req)`.
- **Audit Logging (`src/lib/security/audit-logger.ts`):**
  - `logAuditEvent()` upserts a Prisma `User` row by email and writes to `AuditLog` (`action`, `entityType`, `entityId`, `metadata`, `ipAddress`). Errors are caught and logged as warnings so audit failures never block business operations.

### 3.3 Database & Storage Boundaries

- **Primary Database — PostgreSQL via Prisma (`src/lib/prisma.ts`, `prisma/schema.prisma`):**
  - Connection via `pg.Pool` (`max: 5`, `idleTimeoutMillis: 20_000`, `connectionTimeoutMillis: 10_000`) + `@prisma/adapter-pg` using `DIRECT_URL || DATABASE_URL` (forces `sslmode=disable` for `localhost`/`127.0.0.1`).
  - Singleton cached on `globalThis` with HMR delegate staleness check (`isClientCurrent`) and transient socket retry (`withPrismaRetry`).
  - **34 Models across 7 Domains:**
    - *Core CRM:* `Company`, `CompanyNote`, `Contact`, `Relationship`, `RelationshipInteraction`, `Opportunity`, `OpportunityInsight`, `ProjectWorkspace`
    - *Activities & Calendar:* `Activity`, `ActivityCalendarBinding`, `ActivityContact`, `ActivityCompany`
    - *Relationship & Account Intelligence:* `StakeholderInfluenceProfile`, `DecisionMakerProfile`, `AccountHealthRecord`, `ExpansionSignal`
    - *M365 Sync & Documents:* `MeetingRecord`, `MeetingParticipantRecord`, `MeetingCommitmentRecord`, `EmailMessageRecord`, `EmailIngestExclusion`, `MailThreadHandled`, `DocumentRecord`, `ExternalIntegration`, `WebhookSubscription`, `TeamsChannelBinding`
    - *AI & Knowledge:* `KnowledgeProposalRecord`, `SmartAssistExploration`, `CoPilotDismissal`
    - *Market & Tenders:* `Tender`, `MarketFactDecision`, `MarketFactRecord`
    - *Workflows & Security:* `WorkflowRule`, `WorkflowExecution`, `User`, `AuditLog`, `Notification`
- **Legacy / Secondary Flat-File Stores (Outside PostgreSQL):**
  - `src/lib/pipeline-db.ts` (`src/data/pipeline-db.json` locally; `/tmp/pipeline-db.json` on Vercel): Fallback for Companies/Opportunities/Activities in dev/CI, and the **sole** persistence store for `LocalRawMaterialsRepository`, `LocalCommercialPackagesRepository`, analytics, and legacy research reports.
  - `src/lib/users-access-db.ts` (`src/data/users-access.json`): Sole persistence store for `/api/administration/users*`.
  - `src/lib/project-db.ts`: Persists to Prisma `ProjectWorkspace` but bootstraps/normalizes against bundled `src/data/projects-db.json` and `src/data/projects-data.ts`.
- **Blob / Document Storage:**
  - SharePoint Online document libraries (provisioned per Company/Opportunity/Project via Graph) for SmartDocs.
  - Vercel Blob (`@vercel/blob`) for uploaded business card scans (`src/app/api/crm/intake/card/scan/route.ts`).

---

## 4. Immediate Red Flags & Architectural Inconsistencies

### Critical (Security & Broken Core Flows)

1. **Microsoft Graph Webhook `clientState` Verification Bypass** — `src/app/api/m365/graph-webhook/route.ts:62`  
   ```ts
   if (notice.clientState && notice.clientState !== row.clientState) continue;
   ```
   Because `notice.clientState` is truthy-gated, an attacker who omits `clientState` (or sends `""`) completely bypasses secret verification and can trigger mail delta syncs for any known `subscriptionId`. Must reject whenever `!row.clientState || notice.clientState !== row.clientState`.

2. **Open Entra Sign-In + Over-Privileged Role Assignment** — `src/lib/auth.ts:72-78, 154-166, 444-473` & `src/lib/security/rbac.ts:9-20`  
   - `signIn` callback unconditionally returns `true` (even inside its `catch` block — fail-open) and defaults `AZURE_AD_TENANT_ID` to `"organizations"` if unset.
   - Any non-Standard-Bio Microsoft account receives `"commercial"`, which maps to Enterprise `MANAGER`, granting access to **all** CRM resources (`canAccessResource` returns `true` for `ADMIN` and `MANAGER`).
   - Every internal `@standard.bio` / `INTERNAL_DOMAINS` user is automatically granted `"superuser"` (`ADMIN`) with full destructive & admin privileges, with no per-user revocation mechanism.

3. **Teams Bot Endpoint Blocked by Middleware AND Missing Bot Framework Auth** — `src/middleware.ts:66-88` & `src/app/api/teams/bot/route.ts:25-75`  
   - `/api/teams/bot` is not whitelisted in `src/middleware.ts`, meaning real Microsoft Bot Framework callbacks (which carry an Azure Bot Bearer JWT, not a NextAuth cookie) will receive `401 Unauthorized`.
   - Conversely, `src/app/api/teams/bot/route.ts` performs zero Bot Framework JWT signature/issuer validation, so whitelisting it without adding verification would expose an unauthenticated endpoint.

### High (Security, Production Stability & Split-Brain Architecture)

4. **SSRF Vulnerability in Website Discovery Crawler** — `src/lib/discovery/website-fetch.ts:75-156`  
   `normalizeWebsiteUrl()` and `fetchHtml()` fetch arbitrary user-supplied `http(s)` URLs with `redirect: "follow"` and perform no DNS/IP validation to block loopback (`127.0.0.1`, `::1`), RFC1918 private networks, or cloud metadata endpoints (`169.254.169.254`).

5. **User Administration Store Disconnected from Auth & Broken on Vercel (`EROFS`)** — `src/lib/users-access-db.ts:9, 28-30` vs `prisma/schema.prisma:962` vs `src/lib/auth.ts:72-78`  
   - `/api/administration/users*` reads and writes directly to `path.join(process.cwd(), "src/data/users-access.json")` with no Prisma integration and no `/tmp` fallback — writes will fail with `EROFS` on Vercel's read-only deployment filesystem.
   - The Prisma `User` table is only populated as a side-effect foreign key by `logAuditEvent()` (`src/lib/security/audit-logger.ts:54-66`).
   - Neither `users-access.json` nor Prisma `User.role` is consulted during authentication (`src/lib/auth.ts`), so admin role edits have no runtime enforcement effect.
   - Additionally, `AuthProvider` (`src/context/auth-context.tsx:40-65`) permits client-side `setRole()` overrides, creating UI-vs-API permission drift.

6. **Production Debug Flags, Hardcoded Observability & Ephemeral Secret Fallback**  
   - `src/lib/auth.ts:351`: `debug: true` is unconditionally hardcoded on `authOptions` in production.
   - `src/instrumentation-client.ts:8-11`, `sentry.server.config.ts:8-11`, `sentry.edge.config.ts:8-11`: Sentry DSN is hardcoded in source and `tracesSampleRate: 1` (100% trace capture) is active in production.
   - `src/lib/auth-env.ts:15, 59-79`: Hardcodes `FALLBACK_AZURE_AD_CLIENT_ID`; if `AUTH_SECRET`/`NEXTAUTH_SECRET` is missing in production, `resolveAuthSecret()` generates a per-process ephemeral secret, causing silent cross-instance session invalidation on serverless/multi-replica deployments.

7. **Multi-Store Split-Brain Under "SharePoint" Facade** — `src/services/sharepoint/factory.ts`, `src/lib/pipeline-db.ts`, `src/services/sharepoint/repositories/local/*`  
   - Core entity APIs route through a `services/sharepoint/` abstraction whose default transport is `Local*Repository`, yet `LocalCompaniesRepository`/`LocalDealsRepository` delegate to Prisma with JSON fallback while `LocalRawMaterialsRepository` and `LocalCommercialPackagesRepository` persist exclusively to `pipeline-db.json` (which maps to ephemeral `/tmp/pipeline-db.json` on Vercel, losing mutations across cold starts and instances).
   - `BrowserSharePointServices` (`src/services/sharepoint/browser/index.ts:31, 113, 140`) defaults its client role parameter to `"superuser"` and sends `x-smartcrm-role` (now stripped by middleware, leaving dead/misleading plumbing).

### Medium (Consistency, Governance & Runtime Limits)

8. **Next.js 16 Convention Drift (`middleware.ts`)** — `src/middleware.ts`, `package.json` (`next: 16.2.10`)  
   Uses `src/middleware.ts` rather than Next.js 16's `proxy.ts` convention (per `AGENTS.md` / Next.js 16 breaking changes).

9. **Triplicated Opportunity API Routes & Inconsistent Role Resolution** — `src/app/api/deals/`, `src/app/api/opportunities/`, `src/app/api/pipelines/`  
   - Three overlapping API prefixes serve opportunity records with divergent write paths (`/api/deals` via `SharePointServices` vs `/api/opportunities` direct Prisma + SharePoint folder provisioning; `/api/pipelines` legacy GET alias).
   - Route handlers inconsistently use `resolveRequestRole()` (`src/app/api/companies/route.ts:37`, falls back to `auth()`) versus `getRequestRole()` (`src/app/api/deals/route.ts:34`, `src/app/api/opportunities/route.ts:51`, header-only).

10. **In-Memory LLM Budget Gate & Unmetered Secondary LLM Path** — `src/lib/ai/token-economy.ts:209`, `src/lib/ai/openai-json.ts:34, 75`  
    - `UsageLedger` and `ResultCache` live in process memory, so daily/monthly USD caps (`LLM_DAILY_BUDGET_USD`, `LLM_MONTHLY_BUDGET_USD`) reset on every serverless cold start and do not aggregate across concurrent instances.
    - `openAiJsonText()` records `costUsd: null` and bypasses the USD budget gate entirely, creating dual LLM paths with asymmetric cost controls.

11. **Permissive Plaintext Fallback in Token Decryption** — `src/lib/encryption.ts:65-69`  
    `decryptToken()` silently returns any string not prefixed with `enc:v1:` as plaintext without warning or strict mode, masking potential unencrypted OAuth token regressions in `ExternalIntegration`.

### Low (Repository Hygiene)

12. **Tracked Scratch Logs & Untracked Database Dumps in Repo Root** — `.gitignore`, workspace root  
    - Committed scratch/output files in root: `tmp-sql.sql`, `tsc-result.txt`, `prisma-db-push-output.txt`, `prisma-dev-output.txt`, `prisma-migrate-output.txt`, `project-structure.txt`, `brief.json`, `company.json`.
    - Untracked database backups present in root (`neon_backup.json`, `neon_backup.sql`, `backup_neon.js`) are not covered by `.gitignore`, creating an accidental commit/data-leak hazard.
    - Duplicated agent skill trees across `.agents/skills/` and `.claude/skills/` (90+ duplicated files reported by Graphify).
