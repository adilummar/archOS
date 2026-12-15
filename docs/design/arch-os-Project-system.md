# Arch OS — Design System (Project Tab UI)

Extracted from the five Farm House project-tab screens: **Task, Description, Overview, Meetings, Site Visits**.
Dark, quiet, data-dense UI for an architectural project-management tool. Green is the only "brand" accent; amber and orange carry status.

---

## 1. Principles

1. **Dark and calm.** Near-black canvas, slightly lighter cards, hairline borders. No shadows, no gradients.
2. **Green = progress and action.** Primary buttons, completed states, progress fills, active tab.
3. **Amber = in progress, orange = risk.** Orange is reserved for overdue and risk so it always draws the eye.
4. **Small uppercase labels, big numbers.** Every metric is a tiny label over a large figure.
5. **Hierarchy is Milestone → Task.** Tasks always appear grouped under their milestone.
6. **One layout shell for every tab.** Only the content area below the tab row changes.

---

## 2. Design tokens

### 2.1 Color

| Token | Hex | Use |
|---|---|---|
| `bg-canvas` | `#0b0b0b` | Page background |
| `bg-card` | `#111111` | Cards, panels |
| `bg-raised` | `#1a1a1a` | Milestone number badge |
| `bg-milestone-active` | `#141a16` | Expanded / current milestone row |
| `border-card` | `#232323` | Card outline, tab-row underline, metric divider |
| `border-divider` | `#1d1d1d` | Row separators, rail edge |
| `border-control` | `#2a2a2a` | Filter pills, date blocks |
| `border-checkbox` | `#444444` | Unchecked circle |
| `track` | `#222222` | Progress-bar track, timeline connector |
| `text-primary` | `#eeeeee` | Body text, titles |
| `text-body-soft` | `#cfcfcf` | Long-form paragraphs |
| `text-secondary` | `#9a9a9a` | Upcoming items, inactive filters |
| `text-muted` | `#8c8c8c` | Labels, sub-text, inactive tabs, inactive icons |
| `green-500` | `#4f9a72` | Progress fill, active tab underline, done checkbox |
| `green-700` | `#2f6b4f` | Primary button, current-milestone badge |
| `green-300` | `#6fc08f` | Done text, active rail icon |
| `green-200` | `#9fd8b6` | Avatar initials |
| `green-tint` | `#16241c` | Active rail icon background |
| `green-tint-2` | `#1d2a23` | Avatar background |
| `green-border` | `#2a4a39` | Avatar and "Done" chip border |
| `amber-500` | `#e0a030` | In progress / started |
| `amber-border` | `#4a3c1a` | In-progress chip border |
| `risk-500` | `#ff6a33` | Overdue, risk, high severity |
| `risk-border` | `#5a2a14` | Risk chip border |
| `neutral-border` | `#2e2e2e` | Upcoming chip border |

**Status mapping**

| State | Text | Border | Used for |
|---|---|---|---|
| Done | `#6fc08f` | `#2a4a39` | Completed task, filed report |
| In progress / Scheduled | `#e0a030` | `#4a3c1a` | Started task, current milestone, client meeting |
| Upcoming / Internal | `#9a9a9a` | `#2e2e2e` | Not started, low severity |
| Overdue / Risk / High | `#ff6a33` | `#5a2a14` | Overdue count, risk flag, high-severity issue |

### 2.2 Typography

Font: **Poppins** (300, 400, 500, 600), fallback `sans-serif`.

| Role | Size / weight | Notes |
|---|---|---|
| Brand mark | 24 / 500 | Lowercase "arch os", letter-spacing .02em |
| Page title | 32 / 400 | Project name |
| Metric number | 30 / 500 (40 for single hero metric) | Line-height 1.1 |
| Stage title | 20 / 400 | Current stage |
| Card title | 18 / 400 | e.g. "Milestones & tasks" |
| Key-detail value | 15 / 400 | |
| Body, rows, tabs | 14 / 400 | |
| Breadcrumb, buttons | 13 / 400 | |
| Sub-text, filter pills | 12 / 400 | Muted colour |
| Label | 11 / 400 | **Uppercase**, letter-spacing .07em, muted |
| Chip | 11 / 400 | |
| Date-block month | 10 / 400 | Uppercase |

Long-form paragraphs: 14px, line-height 1.7, max width 70ch.

### 2.3 Spacing

| Token | Value | Use |
|---|---|---|
| Page padding | 24 top / 40 sides / 40 bottom | Main area |
| Card padding | 18 | Standard card |
| Card gap | 12 | Between all cards (grid and column gaps) |
| Row padding | 12–14 vertical, 18 horizontal | List rows inside cards |
| Header-in-card padding | 16 vertical, 18 horizontal | Card header strip |
| Key-detail gap | 20 | Between detail pairs |
| Section offset | 20 below tab row, 12 between sections | |

### 2.4 Radius, borders, elevation

| Element | Radius |
|---|---|
| Card | 12 |
| Primary button, rail button, date block | 10 |
| Milestone badge | 8 |
| Chip, filter pill, progress bar | 99 / 4 |
| Avatar, checkbox, timeline node | 50% |

Borders are 1px hairlines. There are **no shadows**; depth comes from the card/canvas contrast only.

### 2.5 Iconography

24×24 viewBox, 20px rendered, stroke `currentColor`, stroke-width 1.8, round caps and joins, no fill. Inactive `#8c8c8c`, active `#6fc08f`. Inline checkmarks use 12px with stroke-width 3.

---

## 3. Layout

- **Left rail:** 64px wide, 1px right border `#1d1d1d`. Menu dots, Home, Projects (active), Site, Team, Inbox at the top; Settings pinned to the bottom. Buttons are 40×40.
- **Main area:** fluid, max-width 1440, padded as above.
- **Header:** breadcrumb on the left (`Projects / Farm House`), brand mark on the right.
- **Title row:** project name and `Client · Location` on the left; **tab row** on the right (Description, Overview, Task, Meetings, Site Visits).
- **Content grids:** 12px gaps; auto-fit columns (min 220–240px) for metric cards; fixed two- or three-column grids for detail screens.
- **Breakpoint:** below 980px multi-column grids collapse to a single column.

Screen layouts:

| Tab | Layout |
|---|---|
| Task | Metric row (wide health card + Approvals + Staff) → left column (Current stage, Open tasks donut, Needs attention) + wide Milestones & tasks card |
| Description | Left: Key details, Project brief. Right: Scope of work, Documents |
| Overview | 4 metric cards → milestone timeline → 3 columns (Deadlines, Workload, Activity) |
| Meetings | Wide Upcoming meetings card + right column (Open action items, Past meetings) |
| Site Visits | Left: Next visit, Open site issues. Right: Visit log table |

---

## 4. Components

### Card
`#111` background, 1px `#232323` border, radius 12, padding 18. **List card** variant: padding 0, with a header strip and divided rows.

### Label + metric
Uppercase 11px muted label, 8px gap, 30px/500 number. Overdue metric uses `#ff6a33` for both label and number.

### Tab
Text button, 14px, padding 10×16, 2px transparent bottom border. Active: white text, `#4f9a72` underline. Inactive: `#8c8c8c`.

### Primary button ("Add Task", "Schedule meeting", "Log visit")
Background `#2f6b4f`, white 13px text, padding 9×16, radius 10, 16px plus icon with 8px gap.

### Filter pill / secondary button
Transparent, 1px `#2a2a2a` border, 12px `#9a9a9a` text, padding 5×12, fully rounded. Active: white text with `#4f9a72` border.

### Chip
11px text, padding 3×10, fully rounded, 1px border. Colours follow the status table in 2.1. Labels: Done, Started / In progress, Upcoming, Risk, *n* overdue, Client / Internal / Authority, High / Low, Filed / Draft.

### Progress bar
4px high, track `#222`, fill `#4f9a72`, fully rounded. Always paired with a small caption (`1/3 tasks`, `10% completed`).

### Avatar
28px circle, `#1d2a23` fill, 1px `#2a4a39` border, 11px `#9fd8b6` initials. Unassigned shows an em dash. Staff cluster: avatar + name + muted "+ team".

### Checkbox (task state)
20px circle. Open: 1.5px `#444` border. In progress: amber ring with 8px amber dot. Done: filled `#4f9a72` with dark checkmark; title turns muted with strikethrough.

### Stage stepper
Vertical list of three steps (checkbox + title + muted status line), preceded by the stage name (amber dash + title) and a progress bar. Upcoming steps are muted.

### Milestone row
Grid: `36px badge | name + sub | progress + caption | status chip | chevron`. Badge: 36×28, radius 8. **Current milestone:** row background `#141a16`, badge `#2f6b4f` with white text, chevron down. **Other milestones:** badge `#1a1a1a`, chevron rotated −90°. Row padding 14×18.

### Task row
Grid: `28px checkbox | title | 112px status chip | 40px avatar | 84px due date`. Padding 12×18, 1px top divider. An "Add task to <milestone>" row in muted text closes each expanded milestone.

### Date block
52px wide, 1px `#2a2a2a` border, radius 10; day number 18px over a 10px uppercase month.

### Donut chart
130px, 14px stroke, centre number 28px. Segments: To do `#4f9a72`, In progress `#e0a030`, In review `#555`. Legend on the right with 8px dots.

### Milestone timeline
Ten 32px circular nodes joined by 2px `#222` connectors. Current node filled `#2f6b4f` with `#4f9a72` border; others outlined `#444`.

### List row (generic)
Flex row, gap 14, padding 14×18, top divider `#1d1d1d`; used for deadlines, workload, activity, scope, documents, meetings, action items, issues.

### Table (Visit log)
Same row pattern with a small uppercase header row and fixed-width columns (Date 90, By 60, Report 90, Purpose flexible).

---

## 5. Patterns

- **Milestone → task hierarchy:** the current milestone is expanded by default; others are collapsed rows showing progress and status. Add-task lives both in the card header (global) and at the foot of each expanded milestone.
- **Risk surfacing:** overdue is shown in orange in the metric row, as a "Risk" chip, as an "*n* overdue" chip on affected milestones, and in the Needs-attention list.
- **Empty and placeholder content:** square-bracket text (`[date]`, `[Staff name]`) marks content to be replaced with real data.
- **Header actions:** one primary button per card, right-aligned. Secondary actions (Edit, Upload, Review all, Minutes) use the filter-pill style.

---

## 6. Accessibility notes

- Buttons carry `aria-label` for icon-only controls (rail, menu, donut).
- Muted text `#8c8c8c` on `#111` is the lowest-contrast text in the system; keep it for labels and sub-text only, never for essential content at small sizes.
- Status is never colour-only: every status colour is paired with a text chip or label.
- Minimum interactive size is 40px for rail buttons; filter pills (about 26px tall) are the smallest target and are candidates for a larger hit area on touch devices.

---

## 7. CSS token starter

```css
:root {
  /* surfaces */
  --bg-canvas: #0b0b0b;  --bg-card: #111111;  --bg-raised: #1a1a1a;  --bg-milestone-active: #141a16;
  /* borders */
  --border-card: #232323;  --border-divider: #1d1d1d;  --border-control: #2a2a2a;  --border-checkbox: #444444;  --track: #222222;
  /* text */
  --text-primary: #eeeeee;  --text-body-soft: #cfcfcf;  --text-secondary: #9a9a9a;  --text-muted: #8c8c8c;
  /* green */
  --green-700: #2f6b4f;  --green-500: #4f9a72;  --green-300: #6fc08f;  --green-200: #9fd8b6;
  --green-tint: #16241c;  --green-tint-2: #1d2a23;  --green-border: #2a4a39;
  /* status */
  --amber-500: #e0a030;  --amber-border: #4a3c1a;
  --risk-500: #ff6a33;   --risk-border: #5a2a14;  --neutral-border: #2e2e2e;
  /* type */
  --font: 'Poppins', sans-serif;
  /* shape */
  --radius-card: 12px;  --radius-control: 10px;  --radius-badge: 8px;  --radius-pill: 99px;
  --gap: 12px;  --card-pad: 18px;
}
```
