# Arch OS — UI System (Obsidian)

Design language for the Arch OS admin dashboard: a dark, calm, architectural workspace where status is read by color and every number has a text label.

## 1. Principles
1. **Quiet by default.** Charcoal surfaces, one green accent. Color is reserved for status and the live timer.
2. **Glanceable.** One tile = one question (How many tasks? Who is overloaded? What am I tracking?).
3. **Never color alone.** Every status color is paired with a text label (e.g. `112% Over`).
4. **Automatic over manual.** Attendance and time are detected, not typed.
5. **Touch friendly.** Interactive targets are at least 44 × 44 px.

## 2. Color tokens

### Surfaces
| Token | Value | Use |
|---|---|---|
| `bg` | `#080808` | Page background |
| `sidebar` | `#0B0B0B` | Sidebar fill |
| `sidebar-border` | `#2B2B2B` | Sidebar frame |
| `tile` | `linear-gradient(160deg,#4A4743,#34322F)` | Standard tile |
| `tile-border` | `rgba(255,255,255,.06)` | Tile edge |
| `row` | `rgba(0,0,0,.22)` | Row inside a tile |
| `track` | `rgba(0,0,0,.35)` | Bar and ring track |
| `chip` | `rgba(255,255,255,.12)` | Small pills |
| `accent-tile` | `linear-gradient(160deg,#2F7556,#25563F)` | Start / live timer tile |

### Text
| Token | Value | Use |
|---|---|---|
| `text` | `#FFFFFF` | Titles, clock |
| `text-tile` | `#F3F1EE` | Text on tiles |
| `text-head` | `#E8E5E1` | Greeting block |
| `text-sub` | `#CFCAC4` | Captions, labels |
| `icon` | `#BDB8B2` | Sidebar icons |

### Status (load, attendance, project health)
| State | Bar / fill | Text on dark | Meaning |
|---|---|---|---|
| Free | `#6FA8FF` | `#8FC0FF` | Load under 60% |
| Good | `#6FDC95` | `#9FE8B5` | 60–85% |
| High | `#FFA64D` | `#FFC38A` | 86–100% |
| Over | `#FF6B5E` | `#FF9A8F` | Above 100% |

Other: overdue number `#FF8A3D`, notification dot `#E5483A`, chart "done" `#8FDDA8`, chart "due" `rgba(255,255,255,.28)`.

Background glow: `radial-gradient(ellipse at 45% 50%, rgba(120,150,120,.55) 0%, rgba(40,80,45,.38) 38%, transparent 70%)`, blurred 30px, rotated 18°, top-right.

## 3. Typography
Font: **Poppins** (300, 400, 500, 600), with a sans-serif fallback.

| Role | Size / weight |
|---|---|
| Wordmark `arch os` | 30 / 300 |
| Clock | 40 / 400 |
| Live timer | 34 / 300 |
| Tile big number | 26 (hero 34) / 400 |
| Tile title | 15 / 400 |
| Body, greeting | 16 / 400 |
| Row text | 12–13 / 400 |
| Caption, label | 11–12 / 400 |

Minimum text size is 11px, used only for secondary labels.

## 4. Spacing, shape, grid
- **Base unit:** 2 px. Common gaps: 6, 8, 10, 12, 16, 22.
- **Tile padding:** 16 × 18 px. **Tile radius:** 10 px. **Pill radius:** 99 px.
- **Dashboard grid:** 4 equal columns, 2 rows of 210 px, 8 px gap.
- **Sidebar:** 62 px wide, 2 px frame, right-side corners rounded 10 px. Main content starts 80 px from the left.
- Page layout, top to bottom: header → time and greeting (indented 64 px) → flexible space → tile grid.

### Tile map
| Position | Tile | Span |
|---|---|---|
| Row 1 | Task | cols 1–2 |
| Row 1 | Approval | col 3 |
| Row 1 | Overview | col 4 |
| Row 2 | Start / live timer | col 1 |
| Row 2 | Project | col 2 |
| Row 2 | Staff (load + attendance) | cols 3–4 |

## 5. Components

**Sidebar:** dots menu, then Home (active), Projects, Tasks/Approvals, Staff, Inbox, and Settings pinned at the bottom. The active item uses `#1E2A22` fill with white icon.

**Header:** `arch os` wordmark, notification bell with a red dot, and a menu button.

**Greeting block:** `Good Evening, {name}`, a 2 px white divider, then three status lines (deadlines, approvals, projects at risk).

**Task tile:** open-task count, chips (Due today, In review), a 7-day paired bar chart (done vs due), overdue count in orange, priority count, a legend and a "Next" line.

**Approval tile:** title right-aligned, "N waiting on you" in amber, the two oldest items, and the total count.

**Overview tile:** utilization ring (78%) with billable %, on-time % and the change vs last week.

**Start / live timer tile:** tracking dot, task ID, `HH:MM:SS`, project and task names, a **Pause/Resume** button and a **+** button to start another timer. Only one timer runs per person.

**Project tile:** active count, a segmented health bar (on track / watch / at risk) and a text summary.

**Staff tile:** one row per person with name, load bar, `% + label`, and attendance (`method time · status`). Header shows "N of M in". Footer explains the automatic rules.

## 6. Behavior rules

### Staff load
`load % = planned + tracked hours this week ÷ available hours`, where available hours = contract hours − leave − holidays. The state thresholds are in section 2.

### Automatic attendance
Checked in by the first of:
1. Joining office Wi-Fi.
2. Entering a project geofence (site visits).
3. Starting a timer.

Status: **On time** (within the grace period of shift start), **Late N m**, **On site**, **Absent** (no signal after the grace period). Hours flow to timesheets. Managers can override.

### Timer
Selecting a project then a task starts it. Pause keeps the same entry; Switch task closes the entry and opens a new one. Idle detection asks "Still working?" after inactivity.

## 7. Accessibility
- Status always has a text label as well as color.
- Light text on dark tiles; secondary text `#CFCAC4` on the tile gradient.
- Buttons and icon buttons are at least 44 px tall. Icon-only buttons have `aria-label`.
- Charts and rings use `role="img"` with a text alternative.

## 8. Suggested next screens
Staff detail (opens from Staff tile) · Project detail with timeline · Timer picker (opens from **+**) · Capacity planner · Approvals inbox · Settings (attendance rules, geofences, thresholds).
