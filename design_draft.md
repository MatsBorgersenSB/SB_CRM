# Unified Outlook Calendar and SmartCRM Activity Linking

*   **Author:** Mats Borgersen
*   **Status:** Proposed
*   **Date:** 2026-12-03

--------------------------------------------------------------------------------

## Overview

SmartCRM serves as Standard Bio's organizational knowledge and decision layer above Microsoft 365, yet meetings currently break at the boundary between Outlook Calendar and SmartCRM Activities. Depending on individual habits, colleagues either schedule meetings from SmartCRM or create them directly in Outlook. Both paths currently drop or corrupt contact links, hide meetings from secondary companies, or expose private calendar items.

This design defines a unified, opt-in calendar-to-activity linking contract across the SmartCRM web app (`/calendar`, `/activities`, and Contact, Company, Opportunity, and Project 360 views) and the existing Outlook add-in (`/outlook/meeting-briefing`). Any explicitly chosen non-private Outlook meeting binds to one canonical SmartCRM Activity across all participating colleagues, references real Contact Registry IDs for every linked external attendee, surfaces across every linked Contact 360 and their registered Company 360s, and stays current with Outlook schedule changes without auto-creating contacts or ingesting private appointments.

## The Problem

Today, four interconnected failures break daily meeting work in SmartCRM:

1. **Broken SmartCRM -> Outlook creation:** Creating a meeting in SmartCRM calls Microsoft Graph to schedule a Teams event, but Graph errors (including missing `Calendars.ReadWrite` consent) are swallowed silently. SmartCRM still marks the activity as `TeamsScheduled: true` and kicks the user into an Outlook compose window, forcing a second manual save and leaving the CRM activity disconnected from the real Outlook event.
2. **Dead-end Outlook -> SmartCRM linking:** When a user creates a meeting directly in Outlook (for example, `Alltec × Standard Bio` or `Test meeting 2`) and opens `SmartCRM for Outlook`, the add-in renders an email-oriented `Prepare reply` briefing panel with no action to link the meeting, select contacts, tag an Opportunity or Project, or approve creating an unknown external contact. The existing add-in save endpoint only accepts email message IDs, not calendar appointments.
3. **Broken multi-contact and multi-company visibility:** Linked attendees are stored inside an untyped JSON blob with array-index numbers (`Id: linked.length`) instead of canonical Contact Registry IDs, and Company 360 filtering only inspects the single primary `Company` and primary `Contact`. A meeting with external contacts from two companies vanishes from the second company's 360 view, and two Standard Bio colleagues opening the same Outlook meeting can create duplicate CRM activities because Graph `event.id` differs per mailbox.
4. **Security, privacy, and domain hygiene defects:** Calendar Graph helpers fall back to another colleague's active M365 token whenever the session omits `userObjectId`; calendar queries do not filter `sensitivity === "private"` (exposing personal appointments like `Legetime`); opening an activity briefing triggers an automatic ±18-hour fuzzy matcher that can silently attach a private calendar event to a shared CRM record; and `/api/m365/calendar/upcoming` hardcodes `"standardbio.no"` while omitting `"standard.bio"`, failing to classify Standard Bio colleagues as internal.

The v1 solution fixes these defects under one Prisma-backed linking contract: direct one-step Graph creation from SmartCRM, explicit opt-in linking for saved/sent Outlook meetings inside the existing `/outlook/meeting-briefing` add-in route and SmartCRM web views, canonical multi-contact and derived multi-company visibility, and ETag/TTL-throttled Outlook -> CRM schedule refreshes paired with `"Open in Outlook to edit"` for post-creation logistics changes.

## Goals

*   **Zero double-save on SmartCRM scheduling:** Creating a meeting in SmartCRM writes directly to Outlook Calendar via Microsoft Graph (`Calendars.ReadWrite`), persists the durable calendar binding and Teams join link, and surfaces actionable error or incremental re-consent prompts instead of faking `TeamsScheduled: true` or opening a second compose window.
*   **One-click opt-in linking for saved/sent Outlook meetings:** Users can link any explicitly chosen non-private Outlook meeting to SmartCRM from the Outlook calendar add-in (`/outlook/meeting-briefing`, requiring no manifest redeployment) or from SmartCRM `/calendar` and 360 views.
*   **Single canonical Activity across colleagues:** Two or more `@standard.bio` colleagues opening or linking the same Outlook meeting always resolve to the same single SmartCRM Activity rather than creating duplicates or hitting `404` mailbox errors.
*   **Canonical multi-contact and multi-company 360 visibility:** Every linked activity stores immutable Contact Registry IDs for all linked external contacts and appears consistently on every linked Contact 360, every live registered Company 360 of those contacts (plus any explicitly attached Company), and any tagged Opportunity or Project 360.
*   **Approval-gated creation of missing external contacts:** Unmatched external attendees (excluding `@standard.bio` / `INTERNAL_DOMAINS` colleagues and Exchange room resources) surface an optional, pre-filled approval card to create a Contact in the single Contact Registry, with explicit Company choice for free-mail or unknown domains and zero automatic entity creation.
*   **Strict opt-in privacy and mailbox isolation:** Private appointments (`sensitivity === "private"`) are excluded server-side and client-side across all calendar endpoints, automatic unprompted fuzzy calendar matching is retired, personal unlinked Outlook suggestions are visually isolated from shared 360 upcoming counts, and calendar Graph calls fail closed when the signed-in user has no verified `userAzureOid`.
*   **Fresh schedule logistics without overwriting CRM curation:** Opening or manually refreshing a linked activity updates Outlook-owned schedule details (subject, start/end time, location, Teams join URL, cancellation status, and matched attendees) while preserving CRM notes, decisions, commitments, tags, and manual contact additions/removals.
*   **Indexed queries and operational traceability:** Replace full-table `listActivities()` and `readLiveCompanies()` scans on calendar paths with indexed lookups, and persist per-binding sync diagnostics (`lastSyncedAt`, `lastSyncStatus`, `lastSyncErrorCode`, `lastGraphRequestId`) plus `AuditLog` entries for mutating sync actions.

## Non-Goals

*   **Outlook compose-mode attendee insertion and draft linking (deferred to v2):** Inserting CRM contacts into unsent Outlook drafts (`requiredAttendees.addAsync`), storing draft intent in Office.js `customProperties`, `OnAppointmentSend` activation, and redeploying `outlook/relationship-card/manifest.xml` are excluded from v1.
*   **CRM -> Outlook `PATCH /me/events/{id}` edits (deferred to v2):** Pushing post-creation time, subject, or attendee edits from SmartCRM back to Outlook is excluded from v1. In v1, Outlook owns post-creation logistics via an `"Open in Outlook to edit"` link (`TeamsWebLink`), while v1 stores `isOrganizer` and `etag` so v2 can layer organizer-confirmed `PATCH` cleanly.
*   **Full recurring meeting series synchronization:** Linking a `seriesMaster` or propagating edits across an entire recurring series is out of scope; v1 blocks `seriesMaster` items with plain-English guidance and links individual occurrences independently.
*   **Automatic background calendar ingestion:** SmartCRM will never automatically import or sync un-opted-in Outlook meetings.
*   **Automatic creation or modification of Contacts, Companies, Relationships, or Stakeholders:** All entity creation remains explicitly user-approved per SmartCRM's constitution.
*   **Legacy JSON fallback and SharePoint list transport parity:** Relational calendar bindings and multi-contact joins target Prisma/PostgreSQL only; `pipeline-db.ts` (`ACTIVITY_STORE=json`) and SharePoint list transport are not given parity.

## Open Questions

*   All v1 architectural and policy questions from ideation have been resolved (sensitivity rules and explicit `ActivityCompany` join table are locked into the Technical Plan below).

## Critical User Journeys (CUJs)

### CUJ 1: Schedule a Meeting Directly from SmartCRM (No Double Save)

*   **Given**: A signed-in `@standard.bio` user with active Microsoft 365 `Calendars.ReadWrite` consent opens the meeting creation form from SmartCRM (or from a Company, Contact, Opportunity, or Project 360) and selects two external CRM Contacts from two different registered Companies plus an optional Opportunity.
*   **When**: The user submits the meeting form.
*   **Then**: SmartCRM persists the activity in a pending state, creates the Teams meeting directly in the user's Outlook calendar via Graph using a deterministic `transactionId`, stores the durable `(outlookICalUid, outlookRecurrenceInstanceKey)`, per-mailbox `ActivityCalendarBinding`, join URL, and canonical `ActivityContact` links, and shows the confirmed meeting without opening a second Outlook compose window. If `Calendars.ReadWrite` consent is missing or Graph fails, form state is preserved, `TeamsScheduled` remains `false`, and an actionable re-consent or idempotent retry prompt is displayed.

### CUJ 2: Link an Outlook-Created Meeting and Approve a Missing External Contact

*   **Given**: A user creates and saves/sends a Teams meeting directly in Outlook (such as `Alltec × Standard Bio`) with one known CRM Contact, one unknown external attendee, and one `@standard.bio` colleague, then opens `SmartCRM for Outlook` on that saved calendar event.
*   **When**: The add-in loads `/outlook/meeting-briefing` for the appointment.
*   **Then**: The email `Prepare reply` card is hidden. Above the fold, the pane shows `Not linked`, the compact attendee summary (`1 in SmartCRM · 1 new`, excluding the internal colleague and any room resources), and a primary `Link to SmartCRM` button. The user can optionally expand the single-open approval drawer to create the missing external Contact (selecting or creating their Company explicitly, never inferred from free-mail domains), optionally tag an Opportunity (if at least one linked company is sell-to) or Project, and click `Link to SmartCRM`. The activity is created once and immediately appears on both contacts' Contact 360s, both registered Company 360s, and the tagged Opportunity/Project 360.

### CUJ 3: Second Colleague Opens an Already-Linked Meeting

*   **Given**: Colleague A already linked a customer meeting to SmartCRM, and Colleague B (`@standard.bio`) is an attendee on the same Outlook invite with a different mailbox `event.id`.
*   **When**: Colleague B opens the meeting in `SmartCRM for Outlook` or views the meeting in SmartCRM.
*   **Then**: SmartCRM matches the meeting by `(outlookICalUid, outlookRecurrenceInstanceKey)`, displays `Linked in SmartCRM` pointing to the single existing activity, and upserts Colleague B's own `ActivityCalendarBinding` handle without creating a duplicate activity.

### CUJ 4: Private Calendar Appointment Stays Excluded

*   **Given**: A user has a private Outlook appointment (`sensitivity === "private"`, such as `15:00 Legetime`).
*   **When**: The user opens `/calendar`, any 360 view, or `SmartCRM for Outlook` on that appointment.
*   **Then**: The private event never appears in `/api/m365/calendar/upcoming` or any SmartCRM 360 suggestion list, cannot be matched by background sync, and in the Outlook add-in displays a calm `Private meeting — excluded from SmartCRM` state with no link action and no server-side persistence.

### CUJ 5: Reschedule in Outlook and Refresh in SmartCRM Without Losing Notes

*   **Given**: A linked meeting already has CRM notes, key decisions, an Opportunity tag, and a manually added CRM Contact who is not on the Outlook invite. The organizer clicks `"Open in Outlook to edit"` (or edits directly in Outlook), moves the start time by two hours, and adds another external attendee.
*   **When**: An attending colleague opens the activity detail page in SmartCRM (past the freshness cooldown) or clicks `Refresh from Outlook`.
*   **Then**: SmartCRM fetches the event using `If-None-Match` on the binding's `etag`, updates start/end time, subject, join URL, and matched Outlook attendees, preserves all CRM notes, decisions, tags, and the manually added Contact, and displays a brief inline notice of what changed. If the organizer cancelled the Outlook event, SmartCRM marks the activity `Cancelled in Outlook` while keeping all CRM notes intact.

## Technical Plan (Architecture)

### 1. System Boundary & Data Flow

All Outlook calendar discovery, linking, SmartCRM -> Outlook scheduling, and Outlook -> CRM refreshes flow through one server-side domain service (`CalendarLinkingService`), backed by a hardened Microsoft Graph client and Prisma PostgreSQL tables. Legacy endpoints (`/api/m365/calendar/upcoming`, `/api/m365/outlook/save-meeting`, `/api/activities/[id]/sync-outlook`, `/api/activities/[id]/schedule-teams`) become thin adapters over this service so attendee classification, privacy filtering, and deduplication exist in exactly one place.

```text
+-----------------------------------+     +---------------------------------------+
| Outlook Add-in (320px Taskpane)   |     | SmartCRM Web App                      |
| /outlook/meeting-briefing         |     | /calendar, /activities, /activities/id|
| (Appointment Read/Saved in v1)    |     | Contact / Company / Deal / Project 360|
+----------------+------------------+     +-------------------+-------------------+
                 |                                            |
                 |  GET  /api/calendar/links/inspect          |  POST /api/activities/[id]/schedule-teams
                 |  POST /api/calendar/links                  |  POST /api/calendar/links/[id]/refresh
                 |  DELETE /api/calendar/links/[id]           |  GET  /api/m365/calendar/upcoming
                 +---------------------+----------------------+
                                       v
                  +----------------------------------------+
                  | CalendarLinkingService (Single Engine) |
                  | - Verified userAzureOid required       |
                  | - Sensitivity gate (private/personal   |
                  |   excluded; confidential warn-confirm) |
                  | - isInternalEmail() + resource filter  |
                  | - Field-ownership refresh partition    |
                  +-------------------+--------------------+
                                      |
          +---------------------------+---------------------------+
          v                                                       v
+----------------------------------+             +-----------------------------------+
| Hardened M365 Graph Client       |             | Prisma PostgreSQL (Single Store)  |
| - No cross-user token fallback   |             | - Activity (+ iCalUId, projectId) |
| - ExternalIntegration.grantedSc. |             | - ActivityCalendarBinding (1:N)   |
| - Typed GraphApiError + Retry    |             | - ActivityContact (M:N, source)   |
| - transactionId + ETag If-Match  |             | - ActivityCompany (M:N explicit)  |
| - client-request-id telemetry    |             | - Contact.primaryEmail (indexed)  |
+----------------------------------+             | - AuditLog                        |
                                                 +-----------------------------------+
```

### 2. Prisma Data Model Changes

All calendar-binding and multi-entity link state moves out of untyped `Activity.details` JSON into indexed relational columns and join tables on PostgreSQL.

1. **`Contact` (`prisma/schema.prisma`)**:
   * Add `primaryEmail String?` (lowercased, trimmed mirror of the primary address in `emails Json[]`) with `@@index([primaryEmail])`.
   * Updated automatically by `src/lib/contact-registry.ts` and `src/lib/discovery/website-import.ts`, and backfilled once from existing `emails` JSON arrays. Replaces `readLiveCompanies()` in-memory email scans with indexed `WHERE primaryEmail IN (...)` queries.

2. **`ExternalIntegration` (`prisma/schema.prisma`)**:
   * Add `grantedScopes String?` populated whenever OAuth tokens are issued or refreshed (`src/lib/m365-client.ts`). Enables deterministic pre-flight checks for `Calendars.ReadWrite` before scheduling from SmartCRM.

3. **`Activity` (`prisma/schema.prisma`)**:
   * Add nullable columns:
     * `outlookICalUid String?`
     * `outlookRecurrenceInstanceKey String?` (`"single"` for `singleInstance`; normalized UTC `originalStart` ISO string for `occurrence`/`exception`)
     * `calendarSyncState String?` (`pending_outlook_create | linked | outlook_create_failed | cancelled_in_outlook | removed_from_outlook`)
     * `calendarTransactionId String?` (deterministic UUID sent to Graph `POST /me/events` as `transactionId` for 30-day idempotency)
     * `projectId String?` (nullable FK to `ProjectWorkspace.id`, `onDelete: SetNull`, `@@index([projectId])`)
   * Add composite unique constraint `@@unique([outlookICalUid, outlookRecurrenceInstanceKey])`. PostgreSQL treats multiple `NULL` pairs as distinct, preserving manual/non-Outlook activities while enforcing cross-mailbox deduplication atomically under concurrent requests.
   * Keep `MeetingRecord` / `MeetingParticipantRecord` intact for FS-008/FS-014 transcript pipelines; join them to `Activity` via `MeetingRecord.externalEventId = Activity.outlookICalUid` when transcript intelligence reads linked activities.

4. **`ActivityCalendarBinding` (new child model, table `activity_calendar_bindings`)**:
   * Decouples cross-mailbox meeting identity (`Activity.outlookICalUid`) from per-mailbox Graph handles (`event.id`).
   * Columns: `id`, `activityId` (FK `Activity.id`, `onDelete: Cascade`), `userAzureOid String`, `mailboxEmail String?`, `mailboxEventId String`, `isOrganizer Boolean @default(false)`, `etag String?`, `changeKey String?`, `webLink String?`, `joinUrl String?`, `lastSyncedAt DateTime?`, `lastSyncStatus String @default("ok")` (`ok | reconsent_required | not_found | cancelled | error`), `lastSyncErrorCode String?`, `lastGraphRequestId String?`, `createdAt`, `updatedAt`.
   * Indexes/Constraints: `@@unique([userAzureOid, mailboxEventId])`, `@@unique([activityId, userAzureOid])`, `@@index([activityId])`.
   * Persisting `isOrganizer` and `etag` in v1 enables v2 organizer-confirmed CRM -> Outlook `PATCH` without another schema migration.

5. **`ActivityContact` (new join model, table `activity_contacts`)**:
   * Columns: `id`, `activityId` (FK `Activity.id`, `onDelete: Cascade`), `contactId` (FK `Contact.id`, `onDelete: Cascade`), `source String` (`outlook_matched | manual_added | manual_excluded`), `role String?`, `addedByOid String?`, `createdAt`, `updatedAt`.
   * Indexes/Constraints: `@@unique([activityId, contactId])`, `@@index([contactId])`.
   * Tracks link provenance so Outlook -> CRM refreshes never erase manually added contacts (`manual_added`) and never re-add contacts a user explicitly unlinked (`manual_excluded`).

6. **`ActivityCompany` (new join model, table `activity_companies`)**:
   * Columns: `id`, `activityId` (FK `Activity.id`, `onDelete: Cascade`), `companyId` (FK `Company.id`, `onDelete: Cascade`), `addedByOid String?`, `createdAt`.
   * Indexes/Constraints: `@@unique([activityId, companyId])`, `@@index([companyId])`.
   * Stores explicitly attached Companies (including internal meetings with zero external attendees). The first explicit company is mirrored into `Activity.companyId` for backward compatibility with legacy readers.

7. **Expand-and-contract `details` JSON mirroring**:
   * During v1 rollout, writes populate both the canonical relational tables and legacy `details` fields (`TeamsEventId`, `TeamsJoinUrl`, `TeamsWebLink`, `Stakeholders`, `LinkedContacts` with real `contact.id` / `ContactID`, `ProjectId`) so existing UI components keep rendering until migrated.

### 3. Canonical 360 Visibility Queries

All 360 views read from one shared Prisma repository contract rather than in-memory `listActivities()` / `matchesCompany()` title filters:

* **Contact 360 (`contactId`)**: `Activity` rows where `EXISTS (ActivityContact WHERE contactId = X AND source != 'manual_excluded')` (with temporary dual-read fallback for un-backfilled legacy rows).
* **Company 360 (`companyId`)**: `Activity` rows matching the SQL union of:
  1. `Activity.companyId = X`,
  2. `EXISTS (ActivityCompany WHERE companyId = X)`,
  3. `Activity.opportunity.companyId = X`, and
  4. `EXISTS (ActivityContact ac JOIN Contact c ON c.id = ac.contactId WHERE ac.activityId = a.id AND ac.source != 'manual_excluded' AND c.companyId = X)`.
* **Opportunity 360 (`opportunityId`)**: `Activity.opportunityId = X`.
* **Project 360 (`projectId`)**: `Activity.projectId = X`.

Query-time derivation through `ActivityContact -> Contact.companyId` ensures Contact company transfers and FS-020 duplicate merges immediately update Company 360 visibility with no stale denormalized copies.

### 4. Hardened Microsoft Graph Client & Privacy Enforcement

1. **Strict mailbox identity (fixes cross-user token leak):** Remove the unconditional fallback in `getActiveM365AccessToken(userObjectId)` (`src/lib/m365-client.ts`) for all calendar callers. Calendar helpers must resolve a verified `userAzureOid` from the signed-in NextAuth session or verified `x-smartcrm-outlook-session` token; if absent, fail closed with `M365_NOT_CONNECTED` (`401`).
2. **Typed `GraphApiError`, timeouts, and `429` handling:** Upgrade `graphRequest()` to send a generated `client-request-id` UUID header, enforce `AbortSignal.timeout` (10s reads / 15s writes), parse Graph error payloads and response headers into a typed `GraphApiError { status, graphCode, graphRequestId, clientRequestId, retryAfterMs, endpointTemplate }`, and apply bounded jittered retry honoring `Retry-After` on `429`/`503`/`504` for idempotent reads and `transactionId`-tagged creates.
3. **Graph `$select` contract & sensitivity gate:** Every calendar query in `src/lib/m365/calendar-events.ts` selects:
   `id,iCalUId,type,seriesMasterId,originalStart,subject,start,end,location,webLink,isOnlineMeeting,onlineMeeting,onlineMeetingUrl,attendees,organizer,isOrganizer,sensitivity,isCancelled,isDraft,changeKey,lastModifiedDateTime,bodyPreview`.
   * `sensitivity === "private"` or `"personal"`: filtered out centrally in all list/inspect/link routes; never persisted or logged.
   * `sensitivity === "confidential"`: excluded from `/api/m365/calendar/upcoming` suggestion lists; allowed only via explicit opt-in in `/outlook/meeting-briefing` when the client passes `confirmConfidential: true` after displaying a visibility warning.
   * `type === "seriesMaster"`: rejected for linking with structured code `UNSUPPORTED_SERIES_MASTER` and plain-English prompt to open a specific occurrence date.
   * Follow `@odata.nextLink` in range queries up to a hard cap of 5 pages (500 events) and return `truncated: true` for AD-001 Filter Transparency.
4. **Attendee classification:** Reuse `isInternalEmail()` (`src/lib/domain-rules.ts`) everywhere (eliminating the hardcoded `"standardbio.no"` set in `calendar/upcoming/route.ts`). Filter out `attendee.type === "resource"` (meeting rooms/equipment) before contact resolution.
5. **Retire unprompted fuzzy auto-linking:** Remove automatic mount-time fuzzy matching (`linkMatchingOutlookEventToActivity`) from `ActivityBriefingView` and `schedule-teams`. Only already-linked activities refresh from Outlook.

### 5. Unified Calendar-Linking API Surface

| Endpoint | Responsibility |
| --- | --- |
| `GET /api/calendar/links/inspect` | Accepts `eventId` (normalized from EWS/REST via `toGraphRestMessageId`) or `iCalUId` + `occurrenceKey`. Enforces verified `userAzureOid` and sensitivity/series rules. Returns `{ eligibility, requiresConfidentialConfirm, linkedActivity, matchedContacts, unknownExternalAttendees, internalColleagues, derivedCompanies, sellToEligible, opportunityOptions, projectOptions }`. If already linked by a teammate, silently upserts the caller's `ActivityCalendarBinding` handle. |
| `POST /api/calendar/links` | Atomic `prisma.$transaction` binding an explicitly chosen Outlook event (`eventId`, `confirmConfidential?`, `contactIds[]`, `companyIds[]`, `opportunityId?`, `projectId?`) to one canonical `Activity`, its `ActivityCalendarBinding`, `ActivityContact` rows, and `ActivityCompany` rows. On `P2002` unique conflict on `(outlookICalUid, outlookRecurrenceInstanceKey)`, attaches the caller's binding and merges new links onto the existing `Activity`. Writes `AuditLog` (`calendar.link`). |
| `POST /api/calendar/links/[activityId]/refresh` | Outlook -> CRM refresh using the caller's `ActivityCalendarBinding` (with fallback `$filter=iCalUId eq '...'` once if the colleague has no binding yet). Enforces 90s freshness TTL on automatic on-open calls (bypassed by explicit `"Refresh from Outlook"` click) and sends `If-None-Match: <etag>` for cheap `304 Not Modified`. Silently no-ops if viewer is not on the invite or has no M365 session. Updates only the **Calendar-Owned Envelope** (`title`, `startDate`, `endDate`, `joinUrl`, `webLink`, `calendarSyncState`, `outlookAttendeesSnapshot`) and adds newly matched `outlook_matched` contacts while preserving `manual_added`, `manual_excluded`, notes, decisions, commitments, and tags. Handles `isCancelled: true` / `404` by setting `calendarSyncState = "cancelled_in_outlook"` / `"removed_from_outlook"` without deleting CRM notes. |
| `DELETE /api/calendar/links/[activityId]` | Removes `ActivityCalendarBinding` rows and clears calendar sync fields while keeping the Outlook event and CRM activity notes intact. Writes `AuditLog` (`calendar.unlink`). |
| `POST /api/activities/[id]/schedule-teams` | Repaired SmartCRM -> Outlook creation. Verifies `userAzureOid` and `Calendars.ReadWrite` in `grantedScopes` (returning `403 RECONSENT_REQUIRED` with incremental consent URL if absent). Persists `calendarSyncState = "pending_outlook_create"` + deterministic `calendarTransactionId` UUID first, resolves attendee emails across **all** `ActivityContact` rows (fixing the single-company pool bug in `activity-attendees.ts`), sends `POST /me/events` with `transactionId` + `singleValueExtendedProperties` (`smartcrmActivityId`), and on success atomically writes `outlookICalUid`, `outlookRecurrenceInstanceKey = "single"`, `ActivityCalendarBinding` (`isOrganizer: true`), `TeamsScheduled = true`, `calendarSyncState = "linked"`, and `AuditLog` (`calendar.create_in_outlook`). On failure, writes `calendarSyncState = "outlook_create_failed"` with typed error code — never setting `TeamsScheduled = true` and never opening a second manual compose window. |

Legacy routes (`GET/POST /api/m365/calendar/upcoming`, `POST /api/m365/outlook/save-meeting`, `POST /api/activities/[id]/sync-outlook`) delegate directly to `CalendarLinkingService` and remain backward-compatible during rollout.

### 6. UI Architecture (Outlook 320px Add-In & SmartCRM Web)

1. **Outlook Add-In (`/outlook/meeting-briefing`, read/saved appointment mode in v1):**
   * Upgraded in place under existing `manifest.xml` (`v1.6.1.0`) — zero M365 Admin Center redeployment required for v1.
   * Detects `Office.context.mailbox.item.itemType === Appointment` and hides email-only `Prepare reply`.
   * Above the fold (3-second test / 320px budget):
     1. One-line status header (`Not linked` | `Linked in SmartCRM` | `Private — excluded` | `Confidential — confirm to link` | `Open a specific meeting date to link`).
     2. Compact attendee bar (`N in SmartCRM · M new`, with `@standard.bio` colleagues collapsed under `Internal (K)` and rooms omitted; never dead-ending when one attendee is unknown).
     3. Single primary action (`Link to SmartCRM` or `Open in SmartCRM`).
   * Progressive-disclosure inline drawers (at most one open at a time):
     * **Create Contact approval drawer**: Opens for one unknown external attendee at a time, pre-filled with cleaned display name and email. Domain-matches an existing Company when unambiguous; never infers or auto-creates a Company for free-mail domains (`gmail.com`, `outlook.com`, `icloud.com`, `yahoo.com`, `hotmail.com`, `live.com`, `proton.me`). Calls Contact Registry with server-side normalized `primaryEmail` deduplication and logs `AuditLog` (`calendar.contact_approved_create`). Optional per attendee so users can link known contacts immediately.
     * **Context tags drawer**: Shows read-only derived Company pills from linked contacts, optional explicit Company additions (`ActivityCompany`), Opportunity selector (enabled whenever at least one derived or explicit company is sell-to, scoped to those companies), and Project selector.
   * Tags add-in requests with `x-outlook-host` metadata (`hostName`, `hostVersion`, `itemType`, `formMode`) for support diagnostics.

2. **SmartCRM Web (`ActivityCreateWizard`, `EntityActivityOverview`, `ActivityDetailKnowledge`):**
   * `ActivityCreateWizard`: Runs a pre-flight check on `grantedScopes` (inline popup incremental consent that preserves form inputs), flags selected CRM Contacts missing an email address (`"No email on file — will link in SmartCRM, won't receive Outlook invite"`), and on Graph failure keeps an actionable partial-save banner (`"Saved in SmartCRM, but Outlook invite was not sent"`) with idempotent retry.
   * `EntityActivityOverview` (Contact 360 & Company 360): Stops adding personal unlinked Outlook events into the shared `"Upcoming (N)"` badge; renders them in a visually separate personal strip labeled `"Only visible to you (from your Outlook) — Link to share in SmartCRM"`. Multi-company meetings display compact attendee/company context so users understand why a meeting appears on each Company 360.
   * `ActivityDetailKnowledge` / `ActivityKnowledgeEditor`: Visually separates **Meeting Schedule & Invitees** (showing `"Synced from Outlook · [relative time]"`, manual `"Refresh from Outlook"`, `"Open in Outlook to edit"` via `TeamsWebLink`, and `"Unlink from SmartCRM (keeps Outlook meeting)"`) from **Meeting Knowledge & Links** (multi-contact picker, explicit company tags, Opportunity/Project tags, notes, decisions, commitments — explicitly never emailing attendees).

## Non-Functional Requirements

*   **Security & Privacy:**
    *   Hard-bind every calendar Graph request to verified signed-in `userAzureOid` (no fallback to another user's `ExternalIntegration`).
    *   Enforce `sensitivity` filtering (`private` and `personal` blocked; `confidential` blocked from suggestions and gated by explicit `confirmConfidential: true` warning) server-side in `CalendarLinkingService` and client-side in the Outlook add-in.
    *   Never log OAuth tokens, private appointment subjects, or full meeting bodies. Write `AuditLog` entries for `calendar.link`, `calendar.unlink`, `calendar.create_in_outlook`, and `calendar.contact_approved_create`.
*   **Performance & Quotas:**
    *   Eliminate `listActivities()` and `readLiveCompanies()` from all calendar lookup/dedupe paths; enforce indexed lookups on `Contact.primaryEmail`, `(outlookICalUid, outlookRecurrenceInstanceKey)`, `ActivityCalendarBinding`, `ActivityContact`, `ActivityCompany`, and `Activity.projectId`.
    *   Restrict automatic on-open Graph refresh strictly to single-item views (never list or 360 aggregate pages), gated by a 90-second freshness cooldown and `If-None-Match: <etag>` (`304 Not Modified`) to stay well within Microsoft Graph's 4-concurrent-requests-per-mailbox limit.
*   **Rollout, Migration & Rollback:**
    *   Execute via 4-phase expand-and-contract: (1) additive Prisma migration (nullable columns, indexes, new join tables), (2) dual-write + idempotent SQL/Node backfill for `Contact.primaryEmail`, `Activity.projectId`, `ActivityContact`, and `ActivityCompany` (lazy hydration of `outlookICalUid` on first Graph touch — no bulk Graph backfill), (3) dual-read cutover + FS-020 contact/company merge updates (`ON CONFLICT DO NOTHING` on `ActivityContact`/`ActivityCompany`), (4) later contract release retiring legacy JSON fallback reads.
    *   Gate the upgraded `/outlook/meeting-briefing` appointment UI behind a server/env feature flag (`ENABLE_CALENDAR_LINKING_UI`) so rollback is an instant Vercel env toggle with zero M365 manifest downgrade needed.
*   **Observability & Triage:**
    *   Persist `lastSyncedAt`, `lastSyncStatus`, `lastSyncErrorCode`, and `lastGraphRequestId` on `ActivityCalendarBinding` and emit structured JSON logs keyed by `clientRequestId`, `userAzureOid`, `activityId`, and `outlookICalUid` so support can trace any failed creation, missing 360 item, or scope error without guessing.

## Alternatives Considered

### Alternative A: Keep Single Scalar `TeamsEventId` and Multi-Contact Links Inside `Activity.details` JSON

*   **Pros**: Zero Prisma schema migration and zero new join tables; fastest initial patch for `matchesCompany()` and `buildActivityPatchFromCalendarEvent()`.
*   **Cons**: Graph `event.id` is mailbox-scoped, so two colleagues attending the same meeting generate duplicate CRM activities or hit `404` on refresh; unindexed JSON blobs force full-table `listActivities()` scans on every lookup; database-level uniqueness cannot guard concurrent link clicks; and FS-020 contact/company merges drift unless every JSON blob is rewritten manually.
*   **Reason for Rejection**: Rejected on technical grounds across five independent review lenses due to cross-mailbox duplication, O(N) table scans, and broken referential integrity.

### Alternative B: Make `MeetingRecord` / `MeetingParticipantRecord` the Primary Calendar Store Instead of Extending `Activity`

*   **Pros**: `MeetingRecord` (`prisma/schema.prisma:502-554`) already defines `@@unique([provider, externalEventId])`, `organizerEmail`, and normalized `MeetingParticipantRecord` foreign keys to `Contact`.
*   **Cons**: Every operational surface in SmartCRM (`/activities`, `/calendar`, `EntityActivityOverview`, Contact/Company/Opportunity/Project 360, SmartAssist attention engines) reads `Activity`, whereas `MeetingRecord` only backs FS-008/FS-014 transcript pipelines. Making `MeetingRecord` primary would require rewriting all activity workspaces or maintaining an error-prone bidirectional mirror.
*   **Reason for Rejection**: Rejected for v1 in favor of extending `Activity` with `ActivityCalendarBinding`, `ActivityContact`, and `ActivityCompany`, while joining `MeetingRecord` by `iCalUId` when transcript intelligence needs linked activity context.

### Alternative C: Automatic Silent Two-Way CRM -> Outlook `PATCH` on Every CRM Edit

*   **Pros**: Eliminates any manual confirmation step when editing meeting fields in SmartCRM.
*   **Cons**: Calling Graph `PATCH /me/events/{id}` immediately emails updated calendar invites to external customers, replaces the entire `attendees` array (silently uninviting rooms, colleagues, or unlinked external attendees if stale), and fails or forks a local calendar copy whenever the editor is not the meeting organizer.
*   **Reason for Rejection**: Rejected by author: external invite updates must never fire silently from CRM edits, and non-organizers cannot authoritatively mutate another user's Outlook invite.

### Alternative D: Ship Organizer-Confirmed CRM -> Outlook `PATCH` in v1

*   **Pros**: Allows the meeting organizer to reschedule times or update Outlook invitees directly from SmartCRM without opening Outlook.
*   **Cons**: Requires live organizer verification, an attendee merge-diff preview UI (to protect rooms, colleagues, and unlinked external attendees), and `412 Precondition Failed` ETag conflict recovery before shipping any v1 value, while keeping high customer-email blast radius.
*   **Reason for Rejection**: Rejected by author for v1 (deferred to v2): `"Open in Outlook to edit"` via `TeamsWebLink` plus Outlook -> CRM refresh safely covers v1 logistics editing, and v1 already stores `isOrganizer` and `etag` on `ActivityCalendarBinding` so v2 can add organizer-confirmed `PATCH` without schema changes.

### Alternative E: Ship Outlook Compose-Mode Attendee Insertion and `OnAppointmentSend` Draft Linking in v1

*   **Pros**: Lets users pick CRM Contacts and toggle SmartCRM linking inside an unsent Outlook compose window before clicking `Send`, using draft-resident Office.js `customProperties` (`singleValueExtendedProperties`) so discarded drafts leave zero ghost CRM records.
*   **Cons**: Requires adding `<Rule ItemType="Appointment" FormType="Edit" />` and Event-Based Activation to `outlook/relationship-card/manifest.xml`, bumping the manifest version above `1.6.1.0`, redeploying through M365 Admin Center (24-72h uneven rollout), and handling Office.js parity quirks across Outlook Web, New Outlook, Classic Desktop, and Mac.
*   **Reason for Rejection**: Deferred to v2: upgrading `/outlook/meeting-briefing` in place ships saved/sent Outlook linking immediately for all users with zero manifest redeployment, while direct SmartCRM -> Outlook creation covers the CRM-first path in v1.

### Alternative F: Materialize Derived Company IDs in a Join Table vs. Single Explicit `Activity.companyId`

*   **Pros**: Materializing all derived Company IDs simplifies simple table filters; keeping only a single scalar `Activity.companyId` avoids adding `ActivityCompany`.
*   **Cons**: Materialized derived company copies go stale whenever a Contact changes employer or is merged under FS-020; conversely, a single scalar `Activity.companyId` cannot attach an internal planning meeting (zero external attendees) to two or more Companies at once.
*   **Reason for Rejection**: Rejected by author: combining an explicit `ActivityCompany` join table (for intentionally attached companies) with live query-time projection from `ActivityContact -> Contact.companyId` and `Activity.opportunity -> Opportunity.companyId` supports multi-company meetings while keeping derived companies automatically accurate.

### Alternative G: Block All Non-`normal` Sensitivity Events (Including `confidential`) vs. Allow `personal`

*   **Pros**: Blocking everything except `normal` is the smallest filter; allowing `personal` avoids blocking users who mis-tag work meetings.
*   **Cons**: Blocking `confidential` prevents linking legitimate NDA customer meetings without editing Outlook sensitivity first; allowing `personal` risks leaking personal appointments into unlinked suggestion lists.
*   **Reason for Rejection**: Rejected by author: excluding `private` and `personal` everywhere while allowing `confidential` only via explicit opt-in inside the Outlook add-in behind a visibility warning balances privacy and NDA deal work.

--------------------------------------------------------------------------------

### Additional Resources

*   `concepts_brief.md` and `docs/designs/outlook-calendar-activity-linking.md` (Goldfish-reviewed ideation brief)
*   `docs/AD-001-filter-transparency.md` (Filter Transparency for paginated/truncated calendar queries)
*   `docs/FS-002-contact-management.md` (Contact Registry single source of truth)
*   `docs/FS-014-post-meeting-notes.md` (Post-meeting notes & `MeetingRecord` context)
*   `docs/FS-020-duplicate-management.md` (Contact & Company duplicate merge hooks)
*   `docs/FS-023-meeting-slot-scheduler.md` (`Activity.SlotProposal` compatibility)

### Future Improvements

*   **Outlook Compose-Mode Contact Picker & Draft Linking (v2):** Add `Appointment`/`Edit` manifest rule + `OnAppointmentSend` Event-Based Activation using Office.js `item.loadCustomPropertiesAsync()` (`singleValueExtendedProperties`) so users can insert CRM contacts and stage SmartCRM linking before clicking `Send` with zero ghost CRM activities for discarded drafts.
*   **Organizer-Confirmed CRM -> Outlook `PATCH` (v2):** Use the `isOrganizer` and `etag` columns already persisted in v1 on `ActivityCalendarBinding` to enable a diff-previewed, `If-Match`-guarded `"Update Outlook invite"` button for meeting organizers.
*   **Recurring Series & `MeetingRecord` Unification (v2+):** Add optional series-level tracking or link FS-008/FS-014 transcript `MeetingRecord` rows directly to canonical `Activity` rows via `outlookICalUid`.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

All changes follow a single expand-and-contract delivery sequence: (1) additive Prisma schema + backfill, (2) hardened M365 Graph client & `CalendarLinkingService`, (3) canonical API routes + thin legacy route adapters, (4) Outlook 320px appointment add-in + SmartCRM web UI updates, and (5) merge hooks + automated verification.

### Target Files to Create/Modify

#### 1. `prisma/schema.prisma` (Modify)

*   **Type / Scope**: Database Schema (Prisma / PostgreSQL)
*   **Proposed Changes**:
    *   Add `primaryEmail String?` and `@@index([primaryEmail])` to `Contact`.
    *   Add `grantedScopes String?` to `ExternalIntegration`.
    *   Add `outlookICalUid String?`, `outlookRecurrenceInstanceKey String?`, `calendarSyncState String?`, `calendarTransactionId String?`, `projectId String?` (with FK to `ProjectWorkspace.id`, `onDelete: SetNull`, `@@index([projectId])`), and `@@unique([outlookICalUid, outlookRecurrenceInstanceKey])` to `Activity`, plus relations to `calendarBindings`, `contactLinks`, and `companyLinks`.
    *   Add model `ActivityCalendarBinding` (`@@map("activity_calendar_bindings")`) with `activityId`, `userAzureOid`, `mailboxEmail`, `mailboxEventId`, `isOrganizer`, `etag`, `changeKey`, `webLink`, `joinUrl`, `lastSyncedAt`, `lastSyncStatus`, `lastSyncErrorCode`, `lastGraphRequestId`, `@@unique([userAzureOid, mailboxEventId])`, `@@unique([activityId, userAzureOid])`, and `@@index([activityId])`.
    *   Add model `ActivityContact` (`@@map("activity_contacts")`) with `activityId`, `contactId`, `source` (`outlook_matched | manual_added | manual_excluded`), `role`, `addedByOid`, `@@unique([activityId, contactId])`, and `@@index([contactId])`.
    *   Add model `ActivityCompany` (`@@map("activity_companies")`) with `activityId`, `companyId`, `addedByOid`, `@@unique([activityId, companyId])`, and `@@index([companyId])`.
*   **Rationale**: Eliminates O(N) full-table scans, enforces cross-mailbox deduplication atomically at the database layer, fixes referential integrity for Contact/Company 360 visibility and merges, and persists scope and sync diagnostics.

#### 2. `prisma/migrations/<timestamp>_calendar_activity_linking/migration.sql` (Create)

*   **Type / Scope**: Prisma SQL Migration (Additive, Zero-Downtime)
*   **Proposed Changes**: Generated additive DDL creating the nullable columns, indexes, unique constraints, and three new tables above.
*   **Rationale**: Safe Phase 1 expand migration that preserves existing queries and enables instant code rollback.

#### 3. `scripts/backfill-calendar-activity-links.ts` (Create)

*   **Type / Scope**: Idempotent Backfill Script (`tsx`)
*   **Proposed Changes**: Batch-backfills `Contact.primaryEmail` (lowercased primary address from `Contact.emails` JSON), `Activity.projectId` (from `details.ProjectId` where matching a real `ProjectWorkspace.id`), `ActivityContact` (from `details.Stakeholders[].contactId` and resolvable `details.Contact`), and `ActivityCompany` (from `Activity.companyId`), using upsert/`skipDuplicates`. Does **not** call Microsoft Graph in bulk; legacy `TeamsEventId`-only rows hydrate `outlookICalUid` lazily on first Graph touch.
*   **Rationale**: Populates relational indexes for existing records without risking Microsoft Graph tenant throttling or expired-token failures.

#### 4. `src/lib/contact-registry.ts` and `src/lib/discovery/website-import.ts` (Modify)

*   **Type / Scope**: Contact Registry Persistence
*   **Proposed Changes**: Keep `Contact.primaryEmail` synchronized (trimmed lowercase) on every `prisma.contact.create`, `update`, and `upsert`, and expose a fast indexed helper `findContactsByEmails(emails: string[])` querying `WHERE primaryEmail IN (...)` plus normalized-email duplicate check before creating a Contact.
*   **Rationale**: Keeps `Contact.primaryEmail` authoritative as single source of truth and eliminates `readLiveCompanies()` memory scans during calendar attendee matching.

#### 5. `src/lib/m365-client.ts` (Modify)

*   **Type / Scope**: Microsoft Graph OAuth & HTTP Transport
*   **Proposed Changes**:
    *   Persist `grantedScopes` on `ExternalIntegration` during token exchange and refresh, and expose a helper `hasM365Scope(integration, scope)`.
    *   Add strict lookup mode `getStrictM365AccessToken(userObjectId: string)` (or require `strictUserMatch: true` for all calendar callers) that fails closed with `M365_NOT_CONNECTED` when `userObjectId` is missing — eliminating the silent fallback to another colleague's `ExternalIntegration` row.
    *   Introduce typed `GraphApiError` (`status`, `graphCode`, `graphRequestId`, `clientRequestId`, `retryAfterMs`, `endpointTemplate`, `isConsentRequired`, `isNotFound`, `isConflict`), attach a generated `client-request-id` UUID header to every request, enforce `AbortSignal.timeout` (10s read / 15s write), support `If-None-Match` (`304 Not Modified`), and implement bounded jittered retry honoring `Retry-After` on `429`/`503`/`504` for idempotent reads and `transactionId`-tagged creates.
    *   Emit structured JSON logs for token refresh/decrypt/scope outcomes without logging secrets or private subjects.
*   **Rationale**: Closes the cross-user token leak, exposes actionable `403` re-consent / `429` throttle errors, and provides 3 AM SRE traceability via `clientRequestId` and `graphRequestId`.

#### 6. `src/lib/m365/calendar-events.ts` (Modify)

*   **Type / Scope**: Microsoft Graph Calendar Read Helpers
*   **Proposed Changes**:
    *   Extend `GraphCalendarEvent` and every `$select` clause to include `iCalUId,type,seriesMasterId,originalStart,organizer,isOrganizer,sensitivity,isCancelled,isDraft,changeKey,lastModifiedDateTime` plus `@odata.etag`.
    *   Switch all token reads to strict `userAzureOid` lookup (`getStrictM365AccessToken`) and propagate typed `GraphApiError` instead of swallowing failures into `[]`/`null`.
    *   Add centralized helpers: `classifyEventSensitivity(event)` (`private`/`personal` -> excluded; `confidential` -> `warn_confirm`; `normal` -> eligible), `computeRecurrenceInstanceKey(event)` (`"single"` vs UTC `originalStart`, rejecting `seriesMaster`), `getMailboxEventByIdWithEtag(oid, eventId, etag?)` (returning `{ notModified: true }` on `304`), and `findMailboxEventByICalUId(oid, iCalUId, occurrenceKey)` for cross-mailbox handle hydration.
    *   Follow `@odata.nextLink` in `listMailboxEventsInRange` up to 5 pages (500 events) and return `{ events, truncated }`.
*   **Rationale**: Centralizes privacy filtering, recurrence handling, pagination transparency (AD-001), and ETag efficiency across all callers.

#### 7. `src/lib/m365/create-teams-event.ts` (Modify)

*   **Type / Scope**: Microsoft Graph Calendar Event Creation
*   **Proposed Changes**:
    *   Require verified `userAzureOid` and check `Calendars.ReadWrite` in `grantedScopes` before issuing `POST /me/events`.
    *   Accept `transactionId` and `smartcrmActivityId`, sending `transactionId` and `singleValueExtendedProperties` (`smartcrmActivityId`) on `POST /me/events` (with a pre-POST lookup on retry by `smartcrmActivityId` to guarantee zero duplicate external invites).
    *   Return a discriminated result (`{ ok: true, eventId, iCalUId, webLink, joinUrl, etag, changeKey, graphRequestId }` vs. `{ ok: false, code: "RECONSENT_REQUIRED" | "NOT_CONNECTED" | "THROTTLED" | "INVALID_RECIPIENT" | "GRAPH_ERROR", message, graphRequestId, reconsentUrl? }`) instead of swallowing errors into `null`.
*   **Rationale**: Eliminates silent creation failures, duplicate customer invites on retry, and fake `TeamsScheduled = true` records.

#### 8. `src/lib/calendar-linking-service.ts` (Create)

*   **Type / Scope**: Core Domain Service (`server-only`)
*   **Proposed Changes**: Single orchestration service implementing:
    *   `inspectOutlookEvent(input)`: normalizes EWS/REST `eventId` via `toGraphRestMessageId`, verifies `userAzureOid`, fetches live event, applies sensitivity and `seriesMaster` guards, classifies attendees using `isInternalEmail()` (`src/lib/domain-rules.ts`) and filtering `attendee.type === "resource"`, runs indexed `findContactsByEmails()`, detects existing `Activity` by `(outlookICalUid, outlookRecurrenceInstanceKey)`, silently upserts the caller's `ActivityCalendarBinding` if already linked, and computes derived Companies, sell-to Opportunity eligibility, and Project options.
    *   `linkOutlookEvent(input)`: runs one atomic `prisma.$transaction` creating/updating `Activity`, `ActivityCalendarBinding`, `ActivityContact` (`outlook_matched` / `manual_added`), and `ActivityCompany` (mirroring first explicit company to `Activity.companyId` and mirroring canonical contact/calendar fields into `details` for backward compatibility). Catches `P2002` unique conflict on `(outlookICalUid, outlookRecurrenceInstanceKey)` to attach the caller's binding and merge links onto the existing `Activity`. Writes `AuditLog` (`calendar.link`).
    *   `refreshLinkedActivity(input)`: refreshes Outlook -> CRM using the caller's `ActivityCalendarBinding` (falling back once to `findMailboxEventByICalUId` if the user is an attendee without a binding yet). Enforces 90s TTL on automatic open (bypassed by explicit Refresh), sends `If-None-Match: <etag>`, silently skips if viewer is not on invite/unconnected, updates only Calendar-Owned Envelope columns + `outlookAttendeesSnapshot`, respects `manual_added` / `manual_excluded` provenance on `ActivityContact`, handles `isCancelled` / `404` non-destructively (`cancelled_in_outlook` / `removed_from_outlook`), and persists sync diagnostics (`lastSyncedAt`, `lastSyncStatus`, `lastSyncErrorCode`, `lastGraphRequestId`).
    *   `unlinkActivityCalendar(input)`: clears calendar binding and sync fields without touching Outlook, writing `AuditLog` (`calendar.unlink`).
    *   `scheduleActivityInOutlook(input)`: implements two-phase `pending_outlook_create` -> Graph `POST /me/events` (`transactionId`) -> atomic `linked` / `outlook_create_failed` transition with `AuditLog` (`calendar.create_in_outlook`).
*   **Rationale**: Consolidates all calendar-linking business rules, privacy enforcement, deduplication, and audit logging behind one testable service boundary.

#### 9. `src/types/activity.ts`, `src/lib/activity-store.ts`, `src/lib/activity-utils.ts`, and `src/lib/activity-attendees.ts` (Modify)

*   **Type / Scope**: Shared Activity Types, Prisma Store & 360 Query Helpers
*   **Proposed Changes**:
    *   `src/types/activity.ts`: Add typed fields on `Activity` / `UpdateActivityInput` for `OutlookICalUid`, `OutlookRecurrenceInstanceKey`, `CalendarSyncState`, `LinkedContactIds`, `ExplicitCompanyIds`, `DerivedCompanyIds`, and `CalendarBindingSummary` (`isLinked`, `isOrganizer`, `lastSyncedAt`, `lastSyncStatus`, `webLink`, `joinUrl`).
    *   `src/lib/activity-store.ts`: Include `contactLinks`, `companyLinks`, and `calendarBindings` in Prisma `rowSelect`; add scoped indexed repository queries (`listActivitiesForContact(contactId)`, `listActivitiesForCompany(companyId)` using the 4-way SQL union, `listActivitiesForOpportunity(opportunityId)`, `listActivitiesForProject(projectId)`); synchronize `ActivityContact` / `ActivityCompany` / `projectId` in `createActivityRecord` and `updateActivityRecord`; remove the 2,000-row contact scan in `resolveLinks()`; guard updates to Calendar-Owned Envelope vs. CRM-Owned Intelligence so refreshes cannot wipe concurrent note edits.
    *   `src/lib/activity-utils.ts`: Fix `matchesCompany()` to also inspect `LinkedContactIds`, `ExplicitCompanyIds`, `DerivedCompanyIds`, `Stakeholders[].contactId`, and `LinkedContacts` (eliminating single-company blind spots); tighten `activityMatchesContact()` to prioritize canonical Contact Registry IDs over substring fallbacks.
    *   `src/lib/activity-attendees.ts`: Fix `resolveActivityAttendeeEmails()` to resolve emails across **all** linked `ActivityContact` records regardless of company (eliminating the single-company pool bug).
*   **Rationale**: Ensures every 360 view, search index, and Graph invite attendee list honors canonical multi-contact and multi-company links consistently.

#### 10. `src/lib/m365/match-activity-calendar-event.ts`, `src/lib/m365/link-outlook-event-to-activity.ts`, and `src/lib/m365/outlook-meeting-capture.ts` (Modify)

*   **Type / Scope**: Legacy M365 Matching & Capture Helpers
*   **Proposed Changes**:
    *   Fix `buildActivityPatchFromCalendarEvent()` to write real Contact Registry IDs (`contact.id` / `contact.ContactID`) instead of array-index `linked.length`, and stop inserting unmatched external attendees as pseudo-contacts without approval.
    *   Retire automatic fuzzy calendar matching in `link-outlook-event-to-activity.ts` (returning unlinked cleanly unless an explicit durable binding exists) and delegate `outlook-meeting-capture.ts` (`saveOutlookMeetingAsActivity`, `findSavedMeetingActivity`) to `CalendarLinkingService` (removing full-table `listActivities()` scans).
*   **Rationale**: Eliminates privacy-violating fuzzy auto-links and prevents drift between legacy helpers and the unified service.

#### 11. New Canonical API Routes (Create)

*   `src/app/api/calendar/links/inspect/route.ts` (Create) — `GET` endpoint delegating to `CalendarLinkingService.inspectOutlookEvent`, enforcing `resolveRequestRole`, verified `userAzureOid`, and logging `x-outlook-host` header metadata.
*   `src/app/api/calendar/links/route.ts` (Create) — `POST` endpoint delegating to `CalendarLinkingService.linkOutlookEvent`.
*   `src/app/api/calendar/links/[activityId]/refresh/route.ts` (Create) — `POST` endpoint delegating to `CalendarLinkingService.refreshLinkedActivity`.
*   `src/app/api/calendar/links/[activityId]/route.ts` (Create) — `DELETE` endpoint delegating to `CalendarLinkingService.unlinkActivityCalendar`.
*   **Rationale**: Provides one uniform, authenticated REST contract shared by both the Outlook add-in and the SmartCRM web app.

#### 12. Existing API Route Adapters (Modify)

*   `src/app/api/activities/[id]/schedule-teams/route.ts` (Modify) — Delegate to `CalendarLinkingService.scheduleActivityInOutlook`; return structured HTTP error/re-consent payloads (`403 RECONSENT_REQUIRED`, `401 NOT_CONNECTED`, `429 THROTTLED`, `422 INVALID_RECIPIENT`) and never set `TeamsScheduled = true` on failure.
*   `src/app/api/activities/[id]/sync-outlook/route.ts` (Modify) — Remove the early short-circuit when `TeamsEventId` is set and remove unprompted fuzzy matching; delegate to `CalendarLinkingService.refreshLinkedActivity`.
*   `src/app/api/m365/calendar/upcoming/route.ts` (Modify) — Replace local `PERSONAL_DOMAINS` (which omitted `"standard.bio"`) with `isInternalEmail()`, filter out `private`/`personal`/`confidential` events, replace `listActivities()` + `readLiveCompanies()` with indexed `(outlookICalUid, outlookRecurrenceInstanceKey)` and `Contact.primaryEmail` lookups, surface pagination `truncated` flag (AD-001), and route `POST` through `CalendarLinkingService.linkOutlookEvent`.
*   `src/app/api/m365/outlook/save-meeting/route.ts` (Modify) — Delegate `GET`/`POST` to `CalendarLinkingService` (supporting email-invite messages while dropping the single-company `404` restriction).
*   **Rationale**: Preserves backward compatibility for all existing clients while guaranteeing one single implementation of privacy, deduplication, and linking rules.

#### 13. Outlook Calendar Add-In UI (Create / Modify)

*   `src/components/m365/outlook-appointment-link-panel.tsx` (Create) — Compact 320px calendar link control gated by `ENABLE_CALENDAR_LINKING_UI`: renders the 3-element above-the-fold header (status, `N in SmartCRM · M new` attendee summary excluding internal colleagues/rooms, single primary `Link to SmartCRM` / `Open in SmartCRM` CTA), confidential confirmation prompt when `requiresConfidentialConfirm` is true, private/seriesMaster excluded states, single-open inline **Create Contact** approval drawer (reusing `OutlookAddContactDialog` / Contact Registry with explicit Company picker and zero free-mail company inference), and single-open **Tags** drawer (derived + explicit Companies, sell-to-scoped Opportunity picker, Project picker).
*   `src/components/m365/outlook-meeting-briefing-pane.tsx` (Modify) — Detect `Office.context.mailbox.item.itemType === Appointment` (read/saved mode), normalize `item.itemId`, pass `x-outlook-host` headers, mount `OutlookAppointmentLinkPanel` above condensed briefing sections, and never dead-end on `"Not ready to brief"` when an appointment has unknown attendees.
*   `src/components/m365/meeting-briefing.tsx` (Modify) — Hide email-only `Prepare reply` CTA whenever rendered for a calendar appointment (`isAppointment` prop).
*   `src/lib/m365/outlook-context.ts` (Modify) — Add lightweight appointment read-mode helper extracting `itemType`, `itemId` (normalized to Graph REST ID), `sensitivity` (client-side short-circuit for private appointments), and `outlookHost` metadata.
*   **Rationale**: Solves the Outlook calendar dead-end immediately inside `/outlook/meeting-briefing` under existing `manifest.xml` (`v1.6.1.0`) with zero M365 Admin Center redeploy.

#### 14. SmartCRM Web UI Surfaces (Modify)

*   `src/components/activities/activity-create-wizard.tsx` (Modify) — Add pre-flight `Calendars.ReadWrite` check with inline popup incremental consent preserving form state, show `"No email on file"` badges on selected Contacts without emails, remove the silent `window.open(fallbackOutlook)` double-save fallback and empty `catch {}`, and render an actionable partial-save banner with idempotent retry on Graph failure.
*   `src/components/activities/entity-activity-overview.tsx` (Modify) — Exclude personal unlinked Outlook suggestions from the shared `"Upcoming (N)"` count, display them in a separate personal strip (`"Only visible to you (from your Outlook) — Link to share in SmartCRM"`), and display compact multi-company/attendee provenance on shared meetings.
*   `src/components/activities/activity-briefing-view.tsx` (Modify) — Trigger automatic refresh only when `activity` already has a durable calendar binding (`CalendarBindingSummary.isLinked`), calling `/api/calendar/links/[id]/refresh` with 90s TTL and displaying a quiet inline notice if visible schedule fields updated.
*   `src/components/activities/activity-detail-knowledge.tsx` and `src/components/activities/activity-knowledge-editor.tsx` (Modify) — Visually separate **Meeting Schedule & Invitees** (`"Synced from Outlook · [time]"`, `"Refresh from Outlook"`, `"Open in Outlook to edit"` via `TeamsWebLink`, `"Unlink from SmartCRM (keeps Outlook meeting)"`) from **Meeting Knowledge & Links** (multi-contact Contact Registry picker, explicit `ActivityCompany` tags alongside read-only derived Company pills, Opportunity/Project pickers, and notes/decisions/commitments).
*   `src/components/calendar/activity-calendar.tsx` (Modify) — Route Outlook event linking through `POST /api/calendar/links` with multi-contact preview rather than single-company-only `POST /api/m365/calendar/upcoming`.
*   **Rationale**: Aligns every SmartCRM web surface with the plain-English vocabulary, strict privacy trust boundary, and multi-contact/multi-company model.

#### 15. Duplicate Merge & 360 Data Consumers (Modify)

*   `src/lib/duplicate-management/merge-companies.ts` (Modify) — Re-point `ActivityCompany` rows during company merge (using `ON CONFLICT DO NOTHING` / duplicate cleanup) alongside existing `Activity.companyId` and `MeetingRecord.companyId` updates.
*   `src/lib/contact-registry.ts` / contact merge helper (Modify) — Ensure contact deduplication/merge re-points `ActivityContact` rows (`ON CONFLICT DO NOTHING` preserving `manual_added` over `outlook_matched`).
*   `src/lib/prisma-data.ts` and `src/app/activities/[id]/page.tsx` (Modify) — Use indexed scoped queries where appropriate and pass canonical `contactLinks`/`companyLinks`/`calendarBindings` through `readLiveActivities()` / `getLiveActivityById()` without breaking existing callers.
*   **Rationale**: Prevents orphaned or lost activity links after FS-020 contact/company merges and keeps Contact/Company/Opportunity/Project 360 views fast and consistent.

#### 16. Automated Tests (Create / Modify)

*   `src/lib/calendar-linking-service.test.ts` (Create) — Unit/integration tests covering: cross-mailbox `(outlookICalUid, outlookRecurrenceInstanceKey)` deduplication and concurrent `P2002` merge, `seriesMaster` rejection vs. distinct recurring occurrences, sensitivity gates (`private`/`personal` excluded, `confidential` requires `confirmConfidential: true`), `isInternalEmail()` classifying `@standard.bio` colleagues and excluding `attendee.type === "resource"`, `manual_added`/`manual_excluded` provenance preservation on refresh, `cancelled_in_outlook` non-destructive update, `transactionId` idempotent SmartCRM -> Outlook creation, `RECONSENT_REQUIRED` error handling without setting `TeamsScheduled = true`, and fail-closed `M365_NOT_CONNECTED` when `userAzureOid` is missing.
*   `src/lib/activity-utils.test.ts` (Modify) — Add multi-contact and multi-company `matchesCompany()` and `activityMatchesContact()` regression tests (verifying meetings appear on every linked contact's Contact 360 and every registered + explicit Company 360).
*   `src/lib/m365/calendar-events.test.ts` (Create) — Unit tests covering Graph `$select` sensitivity filtering, `If-None-Match` (`304`) handling, `Retry-After` `429` retry, `@odata.nextLink` 5-page cap with `truncated: true`, and strict `userAzureOid` enforcement.

### Verification Plan

*   **Schema & Migration Verification**:
    *   Run `npx prisma validate`, `npx prisma migrate status` / `npx prisma migrate deploy` against a staging/dev Neon branch, and execute `npx tsx scripts/backfill-calendar-activity-links.ts` twice to verify idempotency and zero duplicate rows.
*   **Compilation, Typecheck & Build**:
    *   `npx tsc --noEmit`
    *   `npm run build` (`prisma generate && next build`)
*   **Unit & Service Tests**:
    *   `npx tsx --test src/lib/calendar-linking-service.test.ts src/lib/m365/calendar-events.test.ts src/lib/activity-utils.test.ts src/lib/activity-query.test.ts`
*   **Static Analysis & Linting**:
    *   `npm run lint`
*   **Manual & Live M365 Verification Matrix (CUJs 1–5 + Security/Privacy)**:
    1. **CUJ 1 (SmartCRM -> Outlook create)**: Create a Teams meeting in SmartCRM with two external contacts from two different Companies; verify one Outlook/Teams invite is created directly via Graph with zero second Outlook compose window, `TeamsScheduled = true`, `ActivityCalendarBinding` persisted, and both Contacts + both Companies display the meeting. Revoke `Calendars.ReadWrite` (or simulate missing scope) and verify form state survives popup re-consent and `TeamsScheduled` stays `false` on failure.
    2. **CUJ 2 (Outlook -> SmartCRM link + contact approval)**: Open a saved Outlook meeting with 1 known contact, 1 unknown external contact, and 1 `@standard.bio` colleague in `SmartCRM for Outlook`; verify `Prepare reply` is hidden, `@standard.bio` colleague is collapsed under `Internal`, unknown contact approval drawer creates the Contact in Contact Registry (without auto-creating any Company for free-mail domains), and linking surfaces the activity on all linked Contact 360s, registered + explicit Company 360s, and tagged Opportunity/Project 360.
    3. **CUJ 3 (Cross-mailbox colleague dedupe)**: Have a second `@standard.bio` colleague open the same meeting in Outlook; verify `Linked in SmartCRM` resolves to the single existing `ACT-*` row and inserts their own `ActivityCalendarBinding` with zero duplicate activities.
    4. **CUJ 4 (Privacy & sensitivity)**: Verify `private` (`15:00 Legetime`) and `personal` Outlook appointments never appear in `/api/m365/calendar/upcoming` or 360 strips and show `Private — excluded` in the add-in; verify `confidential` is omitted from suggestions and requires explicit warning confirmation in the add-in; verify missing `userAzureOid` fails closed (`401 M365_NOT_CONNECTED`) instead of reading another user's mailbox.
    5. **CUJ 5 (Outlook reschedule refresh & cancellation)**: Click `"Open in Outlook to edit"`, move start time and add an external attendee, then refresh in SmartCRM; verify start time and new matched contact update while CRM notes, decisions, Opportunity/Project tags, and manually added/excluded contacts remain untouched. Cancel the event in Outlook and verify `Cancelled in Outlook` preserves all CRM notes.
    6. **Recurring series guard**: Open a recurring `seriesMaster` in Outlook and verify linking is blocked with guidance; open two separate occurrence dates and verify each links as an independent `Activity`.

--------------------------------------------------------------------------------

<!-- Provenance: Indicates initial structural drafting via EGM. -->

*Drafted with EGM*

