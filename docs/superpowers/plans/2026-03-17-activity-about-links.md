# Activity About Links (inline strip) Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** On the activity briefing page, always show a simple “About this meeting” strip so users can link Contact, Company, Opportunity, and/or Project without opening Edit. Empty state prompts “Who is this about?”

**Architecture:** New client component `ActivityAboutLinks` under `src/components/activities/`. Wired into `ActivityBriefingView` below Meeting Schedule. Persists via `syncActivityUpdate` (same fields as `ActivityKnowledgeEditor`). Auto-save on each add/remove — no separate Save.

**Files:**
- Create: `src/components/activities/activity-about-links.tsx`
- Modify: `src/components/activities/activity-briefing-view.tsx`

## Task 1: ActivityAboutLinks component

- [x] Build chip strip + empty state + inline search pickers (reuse ContactCombobox / CompanyCombobox patterns or lightweight local search)
- [x] Persist LinkedContactIds, ExplicitCompanyIds, Company, Deal, Contact, ProjectId/ProjectName
- [x] Mount in ActivityBriefingView under Meeting Schedule block
