---
name: SmartCRM
description: The Kiln Ledger. Charcoal ink and one flame mark for Standard Bio's decision workspace.
colors:
  upcycle-orange: "#d6451b"
  upcycle-orange-dark: "#ff7347"
  on-orange: "#ffffff"
  on-orange-dark: "#121014"
  carbon-blue: "#1f1c24"
  carbon-solid-dark: "#0e0d10"
  thermal-red: "#801712"
  thermal-red-dark: "#f0b4ae"
  flame: "#fad491"
  paper: "#f3f3f3"
  dashboard-bg: "#f7f7f8"
  surface: "#ffffff"
  muted: "#f4f4f5"
  border: "rgba(31, 28, 36, 0.1)"
  card-border: "rgba(31, 28, 36, 0.08)"
  muted-ink: "rgba(31, 28, 36, 0.68)"
  dark-bg: "#121014"
  dark-surface: "#161418"
  dark-card: "#1a181c"
  dark-ink: "#eceaee"
typography:
  headline:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.375
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  none: "0px"
  md: "6px"
  lg: "8px"
spacing:
  workspace: "16px"
  workspace-wide: "20px"
  panel: "20px"
  panel-wide: "24px"
  block: "32px"
  section: "40px"
  page: "48px"
components:
  button-primary:
    backgroundColor: "{colors.upcycle-orange}"
    textColor: "{colors.on-orange}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.carbon-blue}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "36px"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.carbon-blue}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "36px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "36px"
  mode-nav:
    backgroundColor: "transparent"
    textColor: "{colors.muted-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "6px 12px"
  mode-nav-active:
    backgroundColor: "rgba(214, 69, 27, 0.1)"
    textColor: "{colors.upcycle-orange}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "6px 12px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.carbon-blue}"
    rounded: "{rounded.none}"
    padding: "20px"
  editorial-input:
    backgroundColor: "rgba(31, 28, 36, 0.02)"
    textColor: "{colors.carbon-blue}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "12px 16px"
  badge:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.carbon-blue}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "2px 6px"
  filter-chip:
    backgroundColor: "rgba(214, 69, 27, 0.06)"
    textColor: "{colors.carbon-blue}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "4px 8px"
  confirm-destructive:
    backgroundColor: "{colors.thermal-red}"
    textColor: "{colors.on-orange}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "6px 12px"
---

# Design System: SmartCRM

## Overview

**Creative North Star: "The Kiln Ledger"**

The Kiln Ledger feels like a workshop book kept beside the heat. The field is warm grey, the color of cooled ash. Carbon ink is a warm near-black, as if the page had sat near the kiln. Upcycle Orange is the live coal: small, rare, and the only mark that should catch the eye. In the dark, that coal brightens so it still reads on charcoal. The voice is exact, warm, and industrial. A sentence does the work a widget would only decorate.

Work surfaces are square plates with a hairline edge, sheets on a bench rather than cards floating in a void. They should feel lifted. No resting shadow is defined in the code yet, so the record does not invent one. Depth today comes from the hairline and from the step between paper, ground, and white. Controls a person presses are slightly rounded and answer the press by scaling to 0.98. A ledger stamp in small capitals names the plate. Under the title, one quiet line says what is alive, with a middle dot between facts, and the orange word reserved for what needs a decision.

The anti-reference is a blue widget dashboard, including the cool slate that still appears in a few explainability lines. This system does not collect equal cards into a grid. One plate leads. One action carries the orange. Reading surfaces use a measured editorial scale. Workspace surfaces use the width of the screen. Expert detail stays folded until someone asks.

**Key Characteristics:**

- Charcoal ink and one flame mark
- A ledger stamp in small capitals names the plate
- One living line under the title, facts separated by a middle dot
- Square work plates, slightly rounded controls
- A tactile press on buttons
- Hairline borders, with shadow reserved for floating layers
- Inter, sentence case, tight tracking on titles
- Expert detail stays folded
- Light and dark share the same roles; dark lightens the flame

## Colors

A warm industrial palette: charcoal, paper, and one furnace orange. Thermal red and flame gold support heat and error. They do not become a second brand.

### Primary

- **Upcycle Orange** (`{colors.upcycle-orange}`): The flame. Primary buttons, the active navigation edge, the focus ring, and the selected mode. Use it on the action, not on the page.
- **Upcycle Orange on dark** (`{colors.upcycle-orange-dark}`): The same role when `html.dark` is set. Lightened so the flame holds on charcoal. Button text on that fill switches to `{colors.on-orange-dark}`.

### Secondary

- **Thermal Red** (`{colors.thermal-red}`): Destructive actions and error status. In dark mode the same role uses **Thermal Red on dark** (`{colors.thermal-red-dark}`).

### Tertiary

- **Flame** (`{colors.flame}`): Pending, heat, and inventory emphasis. A wash or a small mark, not a fill for primary actions.

### Neutral

- **Carbon** (`{colors.carbon-blue}`): Ink, headings, and the `--carbon-blue` variable. The design name is Carbon. The value is a warm near-black, not blue. In dark mode, type flips to **Dark ink** (`{colors.dark-ink}`) and filled chrome uses **Carbon solid** (`{colors.carbon-solid-dark}`).
- **Paper** (`{colors.paper}`): The page field. Also the `--light-grey` variable.
- **Dashboard ground** (`{colors.dashboard-bg}`): The workspace field, a step off paper.
- **Surface** (`{colors.surface}`): Cards, panels, and the command surface in light mode.
- **Muted** (`{colors.muted}`): Secondary button fill and quiet wells.
- **Muted ink** (`{colors.muted-ink}`): Secondary text.
- **Border** (`{colors.border}`) and **Card border** (`{colors.card-border}`): Hairlines. Card border is the quieter of the two.
- **Dark ground** (`{colors.dark-bg}`), **Dark surface** (`{colors.dark-surface}`), **Dark card** (`{colors.dark-card}`): The dark theme's three steps, from field to raised plate.

`--primary` matches Upcycle Orange in light mode and Upcycle Orange on dark in dark mode. `--destructive` matches Thermal Red the same way. `--foreground` matches Carbon in light mode and Dark ink in dark mode.

### Named Rules

**The One Flame Rule.** Upcycle Orange marks the primary action, the active edge, and the focus. It does not fill large surfaces. Its rarity is the point.

**The Carbon Name Rule.** Call the ink Carbon. Leave the stylesheet key `--carbon-blue` as it is. Do not introduce a blue.

## Typography

**Display Font:** Inter (with ui-sans-serif, system-ui, sans-serif)
**Body Font:** Inter (with ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace, for keyboard hints only

**Character:** One family, with the warmth of a workshop book. Titles are semibold and tracked tight, as if stamped once. Body is 14px with relaxed leading, the sentence that carries the decision. Field labels stay at 12px in sentence case. A ledger stamp in small capitals names a plate. It is a mark, not a shout.

### Hierarchy

- **Headline** (600, 1.625rem, line-height 1.25, tracking -0.025em): Editorial page titles. Workspace page titles use the same weight and tracking at 1.25rem, stepping to 1.5rem from 640px.
- **Title** (500, 1rem, line-height 1.375, tracking -0.025em): Section titles and short answers on reading surfaces.
- **Body** (400, 0.875rem, line-height 1.625): Prose and default button text. Editorial body ink is Carbon at about 75% strength. A quieter body sits at 14px as well.
- **Label** (500, 0.75rem, sentence case): Section labels, field labels, and mode navigation. Meta lines sit at 13px in Carbon at about 65% strength.

### Named Rules

**The Sentence Case Rule.** Editorial section labels and field labels are sentence case. The ledger stamp is the named exception: 11px, semibold, uppercase, tracking 0.12em, Carbon at about 60%. Status badges, entity tabs, and the destructive confirm are uppercase too.

**The One Family Rule.** Inter carries the interface. Monospace is for key hints only.

## Layout

The workspace is a fixed sidebar and a fluid column. The sidebar is 3.5rem wide and becomes 13rem from 768px, with a hairline on its right edge. Below that breakpoint the sidebar keeps icons and hides labels.

Workspace columns stack vertically with a 16px gap, 20px from 1280px. Reading surfaces cap at 42rem and use a slower vertical rhythm: 32px inside a block, 40px between sections, 48px down the page. Editorial panels pad 20px, 24px from 640px. Decision workspaces stay on the fluid column. The 42rem cap is for prose, not for the work.

## Elevation & Depth

The intended read is lifted cards. The implementation is still flat at rest: square plates, a 1px hairline, no resting shadow. Do not invent that shadow. Until the code defines one, depth is the hairline plus the tonal step from paper, to dashboard ground, to white.

Layers that float already have shadow. The command palette uses the custom command shadow. Menus and popovers use Tailwind `shadow-lg`. Larger transient panels use `shadow-xl` or `shadow-2xl`. Those values belong to the overlay, not to the resting card.

Hover on a dashboard card does not lift it. It warms the border, mixing the card border 60% with `#e65125` at 40%. That hex is leftover drift from Upcycle Orange, not a second shadow and not a second brand color.

### Shadow Vocabulary

- **Command** (`box-shadow: 0 24px 80px -12px rgba(31, 28, 36, 0.35)`): The command palette in light mode. Dark mode uses `0 24px 80px -12px rgba(0, 0, 0, 0.65)`.
- **Menu** (Tailwind `shadow-lg`): Dropdowns and small panels. The utility is the source. There is no custom menu-shadow token.
- **Transient panel** (Tailwind `shadow-xl`, `shadow-2xl`): Drawers and wizards that cover the work.

### Named Rules

**The Undeclared Lift Rule.** Cards should feel lifted. No resting shadow value exists yet, so none is specified here. Hairlines and tonal steps carry the edge until the code grows a shadow.

**The Float Rule.** Shadow appears on layers that leave the page: the command palette, menus, drawers. A resting plate does not borrow the command shadow.

## Shapes

Work plates are square. Dashboard cards, editorial panels, mode navigation, and status badges use a 0 radius. Controls a person presses use a gentle curve (6px): buttons, compact badges, and most fields outside the editorial input. Grouped controls such as the segmented switch use a slightly larger curve (8px) on the track.

The tactile mark is the press. Primary, secondary, outline, and ghost buttons scale to 0.98 on `:active` over 200ms. Focus is a 2px ring of Upcycle Orange at 40% strength, with no extra offset.

### Named Rules

**The Square Plate Rule.** Surfaces that hold work are square. Radius belongs to the control in the hand, not to the plate under it.

## Components

Buttons feel compact and tactile. Cards feel like plates. Fields feel like ruled lines that acknowledge focus. Orange is the primary action and the active mark, not the background of the tool.

### Buttons

- **Shape:** Gently rounded (6px). Default height 36px, small 32px, large 40px. Icon buttons are 32px square. Horizontal padding is 12px at the default size. Weight 500, 14px, tracking tight. Gap between icon and label is 6px.
- **Primary:** Upcycle Orange fill, white label in light mode, `{colors.on-orange-dark}` in dark mode because `--primary-foreground` swaps. Hover moves to 90% strength of the same fill. Press scales to 0.98. Disabled drops to 50% opacity.
- **Hover / Focus:** 200ms on color and transform. Focus-visible is a 2px ring of the flame at 40%, outline removed.
- **Secondary:** Muted fill, Carbon label, same radius and press.
- **Outline:** Hairline border at 60% of `{colors.border}`, surface at 50% with a slight blur, Carbon label.
- **Ghost:** Muted ink, no border. Hover washes in the orange accent tint (`--accent`).
- **Destructive:** Thermal Red at 15% fill with Thermal Red text. It is not a solid red button.

### Chips

- **Badge:** 6px radius, 12px medium type, 2px by 6px padding, a hairline, and a muted wash. The primary variant tints Upcycle Orange instead.
- **Status badge:** Square. 11px semibold, uppercase, wider tracking, 2px by 8px padding. Active uses an orange wash. Pending uses Flame. Error uses Thermal Red. Success uses Tailwind emerald (emerald-700 text on an emerald-500 wash). Emerald is a status hue, not a brand color.

### Cards / Containers

- **Corner Style:** Square (0).
- **Background:** Surface white in light mode, Dark card in dark mode.
- **Shadow Strategy:** None at rest. See The Undeclared Lift Rule.
- **Border:** 1px card border. Hover warms that border toward the flame.
- **Internal Padding:** Editorial panels use 20px, 24px from 640px. A left rule of 2px Upcycle Orange at 50% strength, with 16px of padding after it, marks a quoted or decisive block.
- **Motion:** The command palette enters in 180ms, rising 8px and scaling from 0.98, on `cubic-bezier(0.22, 1, 0.36, 1)`. Drawers travel on the same curve for 280ms. Both drop their motion when the person prefers reduced motion.

### Inputs / Fields

- **Style:** Editorial fields are square, with a 10% Carbon hairline, a 2% Carbon wash, 12px by 16px padding, and 14px type. Placeholder ink is Carbon at 50%.
- **Focus:** Editorial fields darken the border to Carbon at 20% and step onto the surface color. Many workspace fields instead turn the border Upcycle Orange. Match the surface you are on. Do not mix both treatments in one form.
- **Error / Disabled:** Error is Thermal Red on the status and destructive button. Disabled controls drop to 50% opacity and ignore the pointer.

### Navigation

The sidebar is the primary navigation. Items are 12px, tracking tight, with a 2px left edge. Resting items are muted ink on a transparent edge. The active item takes an Upcycle Orange edge, an accent wash, medium weight, and an orange icon. Below 768px the labels hide and the rail stays icon-width.

Mode navigation (Browse, and the same pattern for filters) is a row of square text buttons. Resting: Carbon at 12% border, Carbon ink at 60%. Active: orange border, orange wash at 10%, orange ink. Hover on a resting item strengthens the Carbon border and the ink. Focus is a 2px ring of Upcycle Orange at 20%.

Search in the sidebar is a muted, 6px-rounded field. Ask SmartAssist uses an orange wash and orange type. One filled orange control in that header cluster is enough.

### Intelligence lead

The one hero plate. A square dashboard card holds, in order: a ledger stamp, a title with an optional status badge, one living line, a short summary capped at 42rem, and the next action in a footer separated by a hairline. Padding is 20px by 16px, stepping to 24px by 20px from 640px. The title is 18px semibold, 20px from 640px.

**The One Plate Rule.** A workspace opens on this lead. It answers what the person is looking at, what is alive, and what to do next. A second hero is a second voice.

### Living line and impact

The living line is 12px, relaxed, Carbon at about 55%. Facts sit on one line, separated by a middle dot. The label is quiet. The value is semibold Carbon, and turns Upcycle Orange only when that fact is the one that needs a decision.

Impact sits under a reason, not under a decoration. A 2px Carbon rule at 10% strength, with 12px of padding after it, introduces a ledger stamp ("Why this matters") and a list of 12px lines at Carbon 55%. This Carbon rule is quieter than the orange accent block. Orange quotes a decision. Carbon explains why it matters.

### Filter transparency

A list says why it looks the way it does. A hairline along the bottom, white ground, 13px medium type: "Showing" the filtered count of the total, both counts in tabular figures at full Carbon. When filters are on, a ledger stamp reads "Active Filters". Each chip is square, an orange wash at 6% with an orange border at 25%, 12px type, the label semibold at Carbon 55%, and a remove mark. Hover warms the border to orange at 45% and the wash to 10%. "Clear all" is 12px semibold orange type, underlined only on hover.

### Disclosure

Detail unfolds in three tiers. Must-see starts open, on a square dashboard plate. Nice-to-have starts closed, on the same plate. Expert starts closed, and its plate is quieter: a Carbon border at 8% and a Carbon wash at 1.5%, with the title at Carbon 65%. The header is a full-width button. A 16px chevron rotates 180 degrees when open. The opened body is separated by a hairline.

### Entity tabs

Tabs sit on a hairline, square, 12px semibold, uppercase, wider tracking. Resting ink is Carbon at 65%. The active tab is Upcycle Orange, with a 2px orange rule along the bottom of the tab. There is no pill and no fill.

### Destructive confirm

A square plate with a Thermal Red border at 25% and a Thermal Red wash at 4%. The title is 12px semibold Carbon. The message is 12px at Carbon 60%. The confirm button is solid Thermal Red, white type, square, 11px semibold, uppercase, wider tracking. Cancel is a Carbon hairline at 15% with the same uppercase stamp in Carbon at 60%. This solid red button lives only in this confirm. The ordinary destructive button stays a wash.

### Explainability

SmartAssist speaks in four lines: what we see, why it matters, what to do, what it changes. "What to do" is the orange line, medium weight. The other lines are 13px. Labels are a smaller stamp, 10px, bold, uppercase, tracking 0.1em. The block sits on an 8px-radius surface with a Carbon hairline. That radius belongs to this opportunity surface, not to workspace plates.

The current type color on those lines is Tailwind slate. That is drift, the cool skin the Kiln Ledger refuses. New work writes the lines in Carbon and the stamp in Carbon at low strength. Do not spread slate.

## Do's and Don'ts

### Do:

- **Do** use Upcycle Orange for one primary action, the active navigation edge, and the focus ring.
- **Do** keep work plates square (0) and pressable controls at 6px.
- **Do** scale buttons to 0.98 on press over 200ms.
- **Do** set type in Inter, sentence case, with the editorial sizes on reading surfaces.
- **Do** keep status, risk, and priority understandable without color alone.
- **Do** honor `prefers-reduced-motion` on the drawer and the command palette.
- **Do** open a workspace on one intelligence lead: a ledger stamp, a title, one living line, and the next action in the footer.
- **Do** show why a list is filtered: the count, a chip for each active filter, and a way to clear them.
- **Do** keep expert detail folded until the person opens it.

### Don't:

- **Don't** build a blue widget dashboard. Carbon is warm near-black. There is no blue in this system.
- **Don't** invent a resting card shadow. Cards should feel lifted, and the value waits until the code defines it.
- **Don't** treat `#e65125` as a second orange. It is leftover drift in the card hover and a few charts. New work uses `{colors.upcycle-orange}`.
- **Don't** set editorial labels in uppercase. Uppercase belongs to the status badge only.
- **Don't** give Flame or Thermal Red equal billing with Upcycle Orange. They mark heat, pending, and error.
- **Don't** put the 42rem reading measure on a decision workspace. That cap is for prose.
- **Don't** copy the slate text in the explainability block. Write those lines in Carbon. Slate is drift.
- **Don't** stack a second hero under the intelligence lead.
