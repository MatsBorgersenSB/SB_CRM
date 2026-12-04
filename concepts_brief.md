# Unified Outlook Calendar and SmartCRM Activity Linking

* **Author:** Mats Borgersen
* **Date:** 2026-12-03

## Overview

SmartCRM users currently hit two broken workflows around meetings: creating a meeting in SmartCRM silently falls back to opening an Outlook compose window that forces a second manual save, and creating a meeting directly in Outlook leaves no clear way to link it to SmartCRM contacts or companies. In the Outlook calendar add-in, `SmartCRM for Outlook` renders an email-oriented `Prepare reply` briefing pane with no action to link the appointment or create missing contacts.

This feature establishes one linking and synchronization contract between Outlook Calendar and SmartCRM Activities for both the Outlook add-in and the SmartCRM web app (`/calendar`, `/activities`, and Contact, Company, Opportunity, and Project 360 views):

* **Explicit opt-in linking from Outlook or SmartCRM:** Any explicitly chosen non-private Outlook meeting binds to one canonical SmartCRM Activity using durable Microsoft Graph identifiers (`iCalUId` + occurrence key and per-mailbox `eventId` handles). Private appointments (such as personal medical appointments) are excluded by default and never auto-ingested.
* **Canonical multi-contact and multi-company visibility:** Linked meetings reference immutable Contact Registry IDs for all linked external contacts (mapping internal `@standard.bio` users — and any configured `INTERNAL_DOMAINS` via `isInternalEmail()` in `src/lib/domain-rules.ts` — as colleagues/owners, never external Contacts). Missing external attendees surface an approval-gated Create Contact flow pre-filled from attendee metadata (never auto-created). Every linked meeting appears across all linked Contact 360s, every registered Company 360 of those contacts (plus any explicitly chosen Company), and any tagged Opportunity or Project.
* **Direct SmartCRM -> Outlook scheduling:** Creating a meeting in SmartCRM creates the Outlook/Teams event directly via Microsoft Graph (`Calendars.ReadWrite`), persists the durable binding and join link, and surfaces actionable errors or re-consent prompts instead of faking `TeamsScheduled: true` and opening a second compose window.
* **Controlled sync boundaries (v1):** Outlook -> CRM refreshes schedule logistics (subject, start/end, join URL, attendees, cancellation status) on open/demand while preserving CRM-owned notes, tags, and manual contact links. In v1, Outlook owns post-creation meeting logistics (SmartCRM renders an `"Open in Outlook to edit"` link via `TeamsWebLink`), deferring organizer-confirmed CRM -> Outlook `PATCH` updates to v2.
* **Two-phase Outlook add-in rollout:** Because users will create meetings in both SmartCRM and Outlook, v1 ships full linking for saved/sent Outlook meetings directly inside the existing `/outlook/meeting-briefing` add-in route (zero manifest redeployment required) alongside SmartCRM `/calendar` and 360 views, deferring unsent compose-draft attendee insertion and `OnAppointmentSend` manifest rollout to v2.

## Analysis

Seven independent Goldfish lenses reviewed this concept against the live SmartCRM codebase (`egm-design`, `egm-codebase-details`, `egm-zoom-out`, `egm-comprehension`, `egm-implementation-readiness`, `egm-structural`, `egm-inventive-catalyst` — all 7 completed).

### Reviewer Status

| Reviewer | Lens | Status |
| --- | --- | --- |
| `egm-design` | Design Critique & Long-Term Tech Debt | completed |
| `egm-codebase-details` | Codebase Details, Migration & Observability | completed |
| `egm-zoom-out` | Contrarian / YAGNI & Code Minimization | completed |
| `egm-comprehension` | UX & Ergonomics | completed |
| `egm-implementation-readiness` | Operations, Scale, Quotas & Rollout | completed |
| `egm-structural` | Structural Integrity & Data Model Boundaries | completed |
| `egm-inventive-catalyst` | Contradiction Elimination & Inventive Transforms | completed |

### Critical Codebase Bugs Uncovered (Must Fix Regardless of Scope)

1. **Cross-user M365 token fallback (`src/lib/m365-client.ts:532-544`):** Calendar helpers pass `oid = await getSessionAzureOid().catch(() => undefined)` into `getActiveM365AccessToken(userObjectId)`. When `userObjectId` is `undefined`, the Prisma query omits the `userObjectId` filter and returns another colleague's active `ExternalIntegration` token. Calendar Graph reads and writes must require a verified signed-in `userAzureOid` and fail closed (`M365_NOT_CONNECTED`) when absent.
2. **Private events unfiltered and fuzzy-matched (`src/lib/m365/calendar-events.ts`, `src/components/activities/activity-briefing-view.tsx:85-106`):** Graph `$select` queries never request `sensitivity`, so private events leak into `GET /api/m365/calendar/upcoming`. Worse, `ActivityBriefingView` calls `POST /api/activities/[id]/sync-outlook` on mount, which runs a ±18-hour fuzzy time/title matcher (`linkMatchingOutlookEventToActivity`) that can silently bind a CRM meeting to a private personal appointment.
3. **Silent Graph failures and missing scope persistence (`src/lib/m365/create-teams-event.ts`, `src/app/api/activities/[id]/schedule-teams/route.ts`, `prisma/schema.prisma:712-731`):** `createTeamsCalendarEvent` catches all Graph errors and returns `null`, `schedule-teams` still writes `TeamsScheduled: true` and kicks the user to a manual Outlook compose URL, and `ExternalIntegration` discards the granted `scope` string returned by Entra (masking users who lack `Calendars.ReadWrite`). `graphRequest()` also drops HTTP status, Graph `error.code`, `request-id`, and `Retry-After` headers.
4. **Corrupted contact IDs and broken multi-company reads (`src/lib/m365/match-activity-calendar-event.ts:209`, `src/lib/activity-utils.ts:329-350`, `src/lib/activity-attendees.ts:65-75`):** `buildActivityPatchFromCalendarEvent` writes `LinkedContacts` using array indices (`{ Id: linked.length, Title: name }`) instead of Contact Registry IDs; `matchesCompany()` ignores `LinkedContacts` and `Stakeholders` (dropping multi-company meetings from secondary Company 360s); `resolveActivityAttendeeEmails` restricts lookup to `activity.Company`'s contacts only (dropping attendees from other companies).
5. **Unbounded full-table scans (`src/lib/m365/outlook-meeting-capture.ts:120-135`, `src/lib/activity-store.ts:208-212,252-259`):** Deduplication calls `listActivities()` (entire `activities` table) and `readLiveCompanies()` (entire company + contact portfolio) on every check/save, `resolveLinks()` fetches up to 2,000 contacts in memory to resolve one ID, and `Contact.email` has no database index.
6. **Hardcoded internal-domain drift (`src/app/api/m365/calendar/upcoming/route.ts:36-47`):** `calendar/upcoming/route.ts` uses a local `PERSONAL_DOMAINS` set that lists only `"standardbio.no"` and omits `"standard.bio"` (Standard Bio's actual user domain) instead of calling `isInternalEmail()` from `src/lib/domain-rules.ts`. All calendar attendee classification must reuse `isInternalEmail()`.

### Core Contradictions & Inventive Resolutions

#### 1. Cross-Mailbox Colleague Deduplication vs. Mailbox-Local Graph `eventId` & Recurring Series
* **Contradiction:** Two colleagues attending the same meeting receive different Graph `event.id` values (mailbox-local and mutable), causing duplicate CRM activities or `404` refresh failures if bound by `event.id`. Conversely, `iCalUId` is shared across mailboxes, but Graph `PATCH /me/events/{id}` requires the caller's own `event.id`, and every occurrence of a recurring series shares one `iCalUId`.
* **Catalog Pattern (Segmentation + Intermediary + Self-Service):** Split logical meeting identity from per-mailbox Graph handles.
  * Store canonical meeting identity on `Activity` as a composite unique key `(outlookICalUid, outlookRecurrenceInstanceKey)` where the instance key is `"single"` for standalone events and UTC `originalStart` for `occurrence`/`exception` items. Block linking `seriesMaster` items with plain-English guidance ("Open a specific meeting date to link it").
  * Store per-mailbox handles in a child table `ActivityCalendarBinding(activityId, userAzureOid, mailboxEventId, isOrganizer, etag, lastSyncedAt, lastSyncStatus, lastSyncErrorCode, lastGraphRequestId)`. When any colleague opens a linked meeting, resolve by `(outlookICalUid, outlookRecurrenceInstanceKey)` and upsert their own mailbox handle automatically.
* **Secondary Trade-offs:** Adds one relational table and requires `$select`ing `iCalUId,type,seriesMasterId,originalStart,isOrganizer,organizer,sensitivity,isCancelled,isDraft,changeKey` plus lazy backfill for legacy `TeamsEventId`-only rows.
* **Ideal Final Result:** Any colleague opening a meeting already linked by a teammate immediately sees the same single `Activity` with zero duplicates, recurring occurrences stay distinct, and each mailbox maintains its own valid Graph handle.

#### 2. Compose-Time Linking vs. Zero Ghost Activities & Manifest Rollout Cost
* **Contradiction:** In Outlook compose mode, an unsent appointment has no durable `eventId` or `iCalUId` until saved or sent. Writing a CRM Activity before `Send` leaves ghost meetings in SmartCRM when users discard drafts; blocking linking until after `Send` forces a two-step workflow. Furthermore, `outlook/relationship-card/manifest.xml` (`v1.6.1.0`) currently omits `<Rule ItemType="Appointment" FormType="Edit" />` and requires M365 Admin Center redeployment (24-72h uneven propagation across Outlook Web, New Outlook, Classic, and Mac).
* **Catalog Pattern (Preliminary Action + Cheap Dispensables + Inversion):** Store compose-time CRM intent inside the Outlook draft itself via Office.js `item.loadCustomPropertiesAsync()` (Exchange `singleValueExtendedProperties`), holding only `{ optIn, contactIds, opportunityId, projectId }`. Discarding the draft deletes the property automatically with zero CRM writes. On `OnAppointmentSend` (with lazy read-mode materialization as fallback), read the intent plus the real `iCalUId`/`eventId` and create the `Activity` idempotently.
* **Contrarian / YAGNI Counter-Argument (`egm-zoom-out`):** Compose-mode Office.js attendee insertion (`requiredAttendees.addAsync`), `saveAsync()`, and `OnAppointmentSend` event activation carry high cross-client fragility and require manifest redeployment. Shipping read/saved appointment linking first inside the existing `/outlook/meeting-briefing` route delivers ~90% of the value immediately without waiting on manifest propagation, leaving compose-mode insertion for v2.
* **Secondary Trade-offs:** Draft custom properties have a ~2.5 KB size ceiling, require manifest Event-Based Activation setup, and face brief Exchange-to-Graph replication lag after Send.
* **Ideal Final Result:** Discarded drafts never touch SmartCRM, while sent meetings carry user-selected CRM intent straight into a durable `Activity`.

#### 3. Two-Way Freshness vs. Zero Accidental Customer Emails & Manual Link Preservation
* **Contradiction:** Keeping meetings fresh across Outlook and SmartCRM conflicts with two hazards: Graph `PATCH /me/events/{id}` replaces the entire `attendees` array (clobbering rooms, colleagues, and unlinked external attendees and immediately emailing external customers), and naive Outlook -> CRM refresh overwrites manually added/removed CRM contact links or user-authored notes.
* **Catalog Pattern (Field-Level Ownership Partition + Organizer Push Gate + Optimistic Concurrency):**
  * Partition fields into **Calendar-Owned Envelope** (subject, start/end, location, joinUrl, webLink, isCancelled, raw `outlookAttendeesSnapshot[]`) vs. **CRM-Owned Intelligence** (notes, decisions, commitments, risks, Opportunity/Project tags, and Contact link provenance: `outlook_matched | manual_added | manual_excluded`).
  * Outlook -> CRM refresh updates only the Calendar-Owned Envelope and applies additive attendee matching while honoring `manual_added` links and `manual_excluded` tombstones, never overwriting notes (enforcing optimistic concurrency or column separation). Cancelled/deleted Outlook events set a `cancelled_in_outlook` status while keeping CRM notes intact.
  * For CRM -> Outlook edits, either **defer Graph `PATCH` in v1** (YAGNI option: render `"Open in Outlook to edit"` via `TeamsWebLink` + on-demand Outlook -> CRM refresh) or restrict `PATCH` strictly to a verified server-side `isOrganizer === true` action that fetches the live event, shows an explicit attendee-visible diff preview, merges non-CRM attendees/rooms intact, and guards with `If-Match: @odata.etag` (`412` conflict recovery).
* **Secondary Trade-offs:** Organizer-confirmed push adds conflict-resolution UI, dirty-state tracking, and live Graph pre-fetch latency.
* **Ideal Final Result:** Outlook schedule changes stay current in SmartCRM without erasing CRM curation, saving CRM notes never emails external contacts, and non-organizers never fork calendar copies.

#### 4. Single Canonical Store vs. Multi-Contact, Multi-Company 360 Visibility & Duplicate Merges
* **Contradiction:** `Activity` stores single `companyId`/`opportunityId` columns and puts contacts/projects in an untyped JSON `details` blob, while a separate `MeetingRecord` + `MeetingParticipantRecord` table pair already exists in `prisma/schema.prisma:502-554` for FS-008/FS-014 transcripts. Keeping links in JSON breaks multi-company queries, referential integrity during FS-020 contact/company merges, and DB uniqueness; duplicating activities per company violates single-source-of-truth.
* **Catalog Pattern (Extraction + Query-Time Projection):**
  * Consolidate calendar-linked meetings onto `Activity` (explicitly bridging or deprecating overlapping `MeetingRecord` write paths) with indexed `projectId` and `Contact.email` columns plus a relational join table `ActivityContact(activityId, contactId, source, createdAt)` referencing `Contact(id)`.
  * Derive Company 360 visibility dynamically via SQL union: `Activity.companyId = X OR Activity.opportunity.companyId = X OR EXISTS (ActivityContact JOIN Contact WHERE Contact.companyId = X)` (plus optional explicit `ActivityCompany` if a meeting must attach to a company with no attending contact yet).
* **Secondary Trade-offs:** Requires an additive expand-and-contract Prisma migration, one-time backfill from legacy JSON `Contact`/`Stakeholders`, updating FS-020 merge handlers to re-point `ActivityContact`, and declaring Prisma-only scope (no parity in `pipeline-db.ts` JSON fallback).
* **Ideal Final Result:** One `Activity` row appears across every linked Contact 360, every live registered Company 360 (automatically staying accurate if a Contact changes company or is merged), and any tagged Opportunity or Project with indexed O(log N) queries.

#### 5. Single-Click SmartCRM -> Outlook Creation vs. Distributed Dual-Write Duplicates
* **Contradiction:** Calling Graph `POST /me/events` before saving to Postgres risks sending duplicate external invites on network timeout or retry; saving to Postgres first without a pending state leaves misleading "scheduled" activities when Graph fails (`401`/`403`/`429`).
* **Catalog Pattern (Two-Phase Intent + Graph `transactionId` Idempotency):**
  * Check `ExternalIntegration.grantedScopes` before submit (preserving form state during popup incremental re-consent) and flag selected contacts who have no email address.
  * Persist the `Activity` first in `syncStatus = "pending_outlook_create"` with a deterministic UUID sent as Microsoft Graph's `transactionId` (30-day create idempotency in Exchange) plus a `singleValueExtendedProperties` correlation tag. On success, atomically store `ActivityCalendarBinding` and transition to `linked`. On failure, keep the activity in `outlook_create_failed` with a typed error (`RECONSENT_REQUIRED`, `NOT_CONNECTED`, `THROTTLED`, `INVALID_RECIPIENT`) and an idempotent retry action — never setting `TeamsScheduled = true` without a confirmed Graph `eventId`.
* **Secondary Trade-offs:** Adds a small creation state machine (`pending_outlook_create -> linked | outlook_create_failed`) and requires storing `grantedScopes` on `ExternalIntegration`.
* **Ideal Final Result:** One click in SmartCRM creates the real Outlook/Teams invite and binds it durably with zero second manual saves and zero duplicate customer invites under retries.

#### 6. UX & Privacy Ergonomics in the 320px Outlook Taskpane & 360 Views
* **320px viewport discipline (`egm-comprehension`):** Hide email-only `Prepare reply` on calendar items. Above the fold, show at most three items: one-line link status (`Not linked` / `Linked in SmartCRM` / `Private — excluded`), compact attendee summary (`2 in SmartCRM · 1 new`, never dead-ending when one attendee is unknown), and one primary CTA (`Link to SmartCRM` or `Open in SmartCRM`). Place unknown-contact approval forms and Opportunity/Project pickers in collapsed single-open inline drawers.
* **Unknown attendee guardrails:** Exclude internal tenant users and `attendee.type === "resource"` (rooms/equipment) from "Create Contact" prompts. Never auto-infer or auto-create a Company from free-mail domains (`gmail.com`, `outlook.com`, `icloud.com`); require explicit user choice of Company (or explicit approval-gated Company creation) and run server-side normalized email deduplication before insert. Make unknown contact creation optional per attendee so a user can link known attendees immediately.
* **360 privacy boundary:** Stop mixing personal unlinked Outlook meetings into the shared `"Upcoming (N)"` count on Contact/Company 360 (`EntityActivityOverview`). Visually isolate them under a clearly labeled personal strip (`"Only visible to you (from your Outlook) — Link to share in SmartCRM"`).
* **Plain-English vocabulary & Graph budgets:** Use one consistent set of user-facing terms (`Link to SmartCRM`, `Linked in SmartCRM`, `Unlink from SmartCRM (keeps Outlook meeting)`), keeping `Graph`, `iCalUId`, `eventId`, and raw `ACT-xxx` IDs out of primary UI copy. Restrict automatic on-open Graph refreshes to single-item views with a freshness cooldown (e.g., 60-120s) and `If-None-Match: <etag>` (`304 Not Modified`), silently skipping refresh for colleagues who are not on the Outlook invite.

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Eliminate cross-user M365 token fallback and exclude `sensitivity === "private"` calendar events centrally across all server and add-in paths; retire unprompted fuzzy auto-linking (`linkMatchingOutlookEventToActivity`).
  * Establish one canonical calendar-linking API and Prisma persistence contract keyed by `(outlookICalUid, outlookRecurrenceInstanceKey)` + per-mailbox `ActivityCalendarBinding` handles + relational `ActivityContact` links + indexed `Contact.email` and `Activity.projectId`.
  * Fix SmartCRM -> Outlook creation (`POST /me/events`) with `grantedScopes` tracking, typed `GraphApiError` + `Retry-After`/timeout handling, `transactionId` idempotency, and actionable re-consent UX (no silent second Outlook compose window, no false `TeamsScheduled: true`).
  * Upgrade the Outlook calendar add-in pane (`/outlook/meeting-briefing`) to replace email `Prepare reply` on appointments with link status, explicit opt-in `Link to SmartCRM`, matched CRM contacts, approval-gated `Create Contact` for unknown external attendees, and optional Opportunity/Project tagging (scoping Opportunity eligibility to sell-to companies).
  * Guarantee every linked meeting appears across all linked Contact 360s, every live registered Company 360 of those contacts (plus any explicitly chosen Company), and any tagged Opportunity/Project 360, with an expand-and-contract migration and observability diagnostics (`lastSyncedAt`, `lastSyncStatus`, `lastGraphRequestId`, `AuditLog`).
  * Refresh Outlook -> CRM schedule logistics on open/demand (single-item views, ETag/TTL throttled) while preserving CRM notes, tags, and manual contact link provenance.

* **Out-of-Scope Non-Goals (v1):**
  * Outlook compose-mode attendee insertion (`requiredAttendees.addAsync`), draft `customProperties`, `OnAppointmentSend` event activation, and `manifest.xml` Edit-mode redeployment (deferred to v2; saved/sent Outlook meetings are linkable in v1 without manifest changes).
  * CRM -> Outlook `PATCH /me/events/{id}` ("Update Outlook invite") pushes (deferred to v2; v1 uses `"Open in Outlook to edit"` via `TeamsWebLink` plus Outlook -> CRM refresh, while storing `isOrganizer` and `etag` on `ActivityCalendarBinding` to support v2 cleanly).
  * Full recurring meeting series synchronization (`seriesMaster` linking or editing all future occurrences at once).
  * Automatic background ingestion of un-opted-in Outlook calendars or private/personal appointments.
  * Auto-creating or auto-modifying Contacts, Companies, Relationships, or Stakeholders without explicit user approval.
  * Supporting the legacy local JSON fallback (`pipeline-db.ts` / `ACTIVITY_STORE=json`) or SharePoint list transport for relational calendar bindings.
  * Multi-tenant/external-calendar federation beyond standard signed-in Microsoft 365 delegated mailbox access.

## Alternatives Weighed

1. **Keep single scalar `TeamsEventId` inside `Activity.details` JSON (no new tables or indexes):**
   * *Status:* Rejected (Blocker risks across 5 review lenses).
   * *Technical Reason:* Graph `event.id` differs per colleague mailbox (causing duplicate CRM activities and 404s across teammates), JSON blobs force O(N) full-table `listActivities()` scans, break relational FK integrity during FS-020 contact/company merges, and prevent database-enforced uniqueness under concurrent linking.
2. **Use `MeetingRecord` / `MeetingParticipantRecord` as the primary calendar store instead of extending `Activity`:**
   * *Status:* Rejected for v1 (extend `Activity` and bridge `MeetingRecord` by `iCalUId`).
   * *Technical Reason:* All calendar UI, `/activities`, `/calendar`, and 360 views read `Activity`, whereas `MeetingRecord` only backs FS-008/FS-014 transcript intelligence. Consolidating calendar bindings onto `Activity` avoids rewriting every activity surface while allowing transcript records to join on `iCalUId`.
3. **Automatic silent two-way CRM -> Outlook `PATCH` on every CRM edit:**
   * *Status:* Rejected by author and reviewers.
   * *Technical Reason:* Graph `PATCH /me/events/{id}` immediately emails external customers, overwrites the full `attendees` array (risking uninviting rooms/colleagues), and fails or forks locally when the editor is not the meeting organizer.
4. **Ship organizer-confirmed CRM -> Outlook `PATCH` in v1 instead of deferring to v2:**
   * *Status:* Rejected by author for v1 (deferred to v2).
   * *Technical Reason:* Shipping `PATCH` in v1 adds attendee merge-diff UI, `412 ETag` conflict recovery, and customer-email blast radius when `"Open in Outlook to edit"` via `TeamsWebLink` plus Outlook -> CRM refresh covers v1 logistics editing safely. `ActivityCalendarBinding` still stores `isOrganizer` and `etag` in v1 so v2 can layer on cleanly.
5. **Ship Outlook compose-mode attendee insertion and `OnAppointmentSend` draft linking in v1 instead of deferring to v2:**
   * *Status:* Deferred to v2 (saved/sent appointment linking ships in v1).
   * *Technical Reason:* Read/saved appointment linking ships immediately inside `/outlook/meeting-briefing` without bumping `manifest.xml` (`v1.6.1.0`) or waiting 24-72h for M365 Admin Center rollout across Outlook Web, New Outlook, Classic, and Mac. Both CRM-created and Outlook-created meetings work in v1; compose-time attendee insertion and draft `customProperties` + `OnAppointmentSend` remain cleanly scoped for v2.
6. **Materializing derived Company IDs in a join table vs. query-time projection via `ActivityContact -> Contact.companyId`:**
   * *Status:* Rejected materialized copies; use query-time projection (plus explicit `Activity.companyId` / optional explicit company links for non-attendee companies).
   * *Technical Reason:* Query-time projection automatically reflects contact company transfers and FS-020 duplicate merges without stale denormalized copies.

## Key Decisions & Staging for Next Steps

Locked decisions carried forward into `/egm-draft`:
* **Both creation entry points supported in v1:** Users can create meetings directly in SmartCRM (single-step Graph `POST /me/events` with `transactionId` idempotency, `grantedScopes` check, and explicit error/re-consent UX — no silent second Outlook compose window) or create meetings in Outlook and link them explicitly via the upgraded `/outlook/meeting-briefing` pane or SmartCRM `/calendar` and 360 views.
* **v1 vs. v2 boundaries:** Outlook compose-mode attendee insertion (`manifest.xml` bump + `OnAppointmentSend` draft `customProperties`) and organizer-confirmed CRM -> Outlook `PATCH` are deferred to v2. In v1, Outlook owns post-creation logistics (via `"Open in Outlook to edit"` + ETag/TTL-throttled Outlook -> CRM refresh), while SmartCRM owns CRM links, notes, decisions, and tags.
* **Persistence topology:** Extend Prisma `Activity` with composite unique `(outlookICalUid, outlookRecurrenceInstanceKey)`, indexed `projectId`, indexed `Contact.email`, and relational child tables `ActivityContact` and `ActivityCalendarBinding` (capturing per-mailbox `mailboxEventId`, `isOrganizer`, `etag`, and sync diagnostics). Bridge `MeetingRecord` by `iCalUId` later; drop `pipeline-db.ts` JSON fallback parity for calendar sync.
* **Privacy, security, and constitutional invariants:** Hard-bind all calendar Graph routes to verified signed-in `userAzureOid` (removing the cross-user token fallback); filter `sensitivity === "private"` centrally and retire unprompted fuzzy auto-linking (`linkMatchingOutlookEventToActivity`); keep linking strictly opt-in per meeting; classify internal `@standard.bio` colleagues (and all configured `INTERNAL_DOMAINS`) exclusively via `isInternalEmail()` in `src/lib/domain-rules.ts` and exclude room resources (`attendee.type === "resource"`) from external Contact creation; require explicit user approval for every new Contact; block `seriesMaster` linking and treat recurring occurrences individually.
