# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are Standard Bio business-development colleagues. They are mid-task in SmartCRM, Outlook, or Teams, deciding what deserves attention and what should happen next.

## Product Purpose

SmartCRM turns information from the business and from Microsoft 365 into understanding, priorities, and action. Success means every interaction increases organizational knowledge, and a colleague can see what they are looking at, what matters, and what to do next without maintaining a database.

## Positioning

SmartCRM is the intelligence layer above Microsoft 365. Sources become knowledge, a priority, and a recommended next action; the person decides. It does not replace Outlook, Teams, Planner, or SharePoint, and it is not a store of records.

## Operating Context

Colleagues use the SmartCRM web app and the Outlook and Teams add-ins. Sources include companies, contacts, opportunities, activities, meetings, emails, documents, SharePoint, Teams, Outlook, and Planner. Standard Bio both sells plants and develops, owns, and operates them. A company's role is classified before an opportunity is assumed.

## Capabilities and Constraints

SmartAssist recommends; the person decides. Search existing knowledge before asking the user.

Binding constraints:

- Reality First: never invent people, companies, relationships, or facts. Leave a fact unknown rather than fill it in.
- Do not auto-create or auto-modify Contacts, Companies, Relationships, or Stakeholders. The ban exists to stop hallucinated entities from becoming registry facts. It is the control in force while a better mechanism is still unchosen. A record can enter the registry when the person explicitly approves it.
- A company is not a client by default. Classify the relationship before treating it as an opportunity.
- Every screen answers what the person is looking at, what matters, and what to do next. Use few elements. Risks and recommendations include why they matter.

Terminology: knowledge is facts, decisions, risks, commitments, relationships, and unknowns, written as business insight.

## Brand Commitments

The product name confirmed here is SmartCRM, for Standard Bio. Voice: the system thinks and the person decides; write for the person making the decision.

The app document title in `src/app/layout.tsx` stays `UPCYCLE` ("Pipeline operations console") for now. Replacing or keeping that title is deferred.

## Evidence on Hand

- Product doctrine: `.cursorrules`, `.cursor/rules/smartcrm-north-star.mdc`, `.cursor/rules/smartassist-constitution.mdc`
- Feature specifications under `docs/`
- Runnable Next.js app (`npm run dev`) and Outlook and Teams add-ins under `outlook/` and `teams/`

No testimonials, pricing, licensing, or customer quotes belong in this record. Do not invent them. Colors, type, and components are implemented in the app and are not recorded here.

## Product Principles

1. Every interaction increases understanding. Sources are inputs; knowledge and the next action are the product.
2. The system recommends. The person decides.
3. Reality before invention. Do not fabricate people, companies, relationships, or facts. Contacts, Companies, Relationships, and Stakeholders change only with the person's explicit approval. That ban is the current control against hallucinated records, while a better mechanism is still unchosen.
4. Classify the relationship before assuming a commercial opportunity.
5. Every surface answers what the person is looking at, what matters, and what to do next, and says why a risk or recommendation matters.

## Accessibility & Inclusion

Standard: WCAG 2.2 Level AA for the web app and the Outlook and Teams add-ins.

Product-specific needs:

- Status, risk, and priority stay understandable without color alone.
- The interface is usable from the keyboard, including inside a narrow Outlook or Teams pane. Focus is visible. Primary actions are large enough to hit in that pane.
- Icon-only actions have accessible names.
- Motion respects the reduced-motion preference.
- Announcements are limited to what deserves attention. Engine internals stay quiet.
- The interface language is English (`lang="en"`) until a language decision is made.
