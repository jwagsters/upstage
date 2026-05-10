# UPSTAGE
## Awards Ceremony Presentation System
### Product Requirements Document — v3.0

| | |
|---|---|
| **Status** | Draft — for development |
| **Audience** | Engineering (Cursor / Claude Opus) |
| **Replaces** | PRD v2.0 — fully superseded |
| **Platform** | Windows primary • macOS architecture-compatible |
| **Distribution** | Portable ZIP — zero installation on operator machine |

---

## 1. Overview

Upstage is a purpose-built, browser-based awards ceremony presentation system. It replaces PowerPoint as the live show runner for awards events — eliminating memory leaks, animation sequencing failures, and the inability to sustain seamless video across slide transitions.

The system runs entirely from a single ZIP file. The operator unzips, double-clicks `show.exe`, and two browser windows open: a control surface and a fullscreen live display. No installation, no internet connection, no IT involvement required.

**Stability is the paramount engineering priority.** Every architectural decision must favour reliability over cleverness.

### 1.1 Design Principles

- **Stability above all.** A crash or visual glitch during a live show is a serious professional failure.
- **Zero installation.** Unzip and double-click. Nothing else required on the operator machine.
- **Last-minute editability.** `show.xlsx` is the only file the client touches. Names, logos, and running order are changeable up to show time with no re-rendering.
- **Complexity hidden from the client.** Theme files, application logic, JSON config, and all internal configuration are bundled inside the executable. The client ZIP contains only `show.exe`, `show.xlsx`, and `assets/`.
- **Two screens only.** Operator laptop (control) and projector or LED wall (live display).
- **Platform portability.** Windows is the primary build target. No decision should close the door on macOS.

---

## 2. Distribution & Launcher

### 2.1 Client ZIP Contents

This is the entirety of what the client receives and touches:

```
upstage-eventname-2026.zip
  show.exe              ← PyInstaller bundle: app + server + all themes
  show.xlsx             ← The only file the client edits
  assets/
    show.json           ← Show-level config (producer-edited, not client)
    overrides.css       ← Empty by default; for on-site design tweaks
    opener.mp4
    bg_main.mp4         ← Primary looping background
    bg_winner.mp4
    bg_hc.mp4
    logos/
    photos/
```

> **Note:** Everything else — themes, templates, theme assets (stings, sparkle videos), application JS/HTML/CSS, and theme.json — lives inside `show.exe` and is never present as loose files in the client ZIP.

### 2.2 show.json

A JSON file in `assets/` edited by the show producer before delivery. Intentionally terse to discourage casual editing by the client.

```json
{
  "theme": "hfm_services",
  "show_title": "Hedge Fund Services Awards Europe 2026",
  "publisher_name": "with.Intelligence",
  "publisher_subbrand": "now a part of S&P Global",
  "event_logo": "assets/event_logo.png",

  "videos": {
    "bg_main":   "assets/bg_main.mp4",
    "bg_winner": "assets/bg_winner.mp4",
    "bg_hc":     "assets/bg_hc.mp4",
    "opener":    "assets/opener.mp4",
    "interval":  "assets/interval.mp4"
  },

  "timing": {
    "crossfade_duration_ms":     1000,
    "shortlist_stagger_ms":       500,
    "sponsor_slide_duration_ms": 4000,
    "opener_fade_out_ms":         1500
  }
}
```

### 2.3 Launcher Sequence

1. Extracts embedded web application files to a temporary directory (`sys._MEIPASS`).
2. Reads `show.json` to determine theme and configuration.
3. Reads `show.xlsx` — parses all sheets.
4. Pre-scans all referenced video files for duration metadata. Serialises to `video_durations.json` served by the HTTP server.
5. Starts plain HTTP server on localhost, ports 8765–8800, first available.
6. Opens `control.html?port=N` and `live.html?port=N` in two browser windows, 500ms apart.
7. Serves files until the operator closes the process. Cleans up temp directory on exit.

> **Note:** No HTTPS required. Browsers grant `http://localhost` full secure-context privileges — Fullscreen API, BroadcastChannel, and all required APIs work without certificate warnings.

### 2.4 PyInstaller Build

```bash
# Windows
pyinstaller --onefile --add-data "web;web" --name show launcher.py

# macOS
pyinstaller --onefile --add-data "web:web" --name show_mac launcher.py
```

Python dependencies: `openpyxl` only. The web application is vanilla JS with no build step and no npm dependencies.

---

## 3. Content Model — show.xlsx

`show.xlsx` contains five sheets. Information and ordering are deliberately separated: content teams fill Categories, Entries, People, and Sponsors first; the show producer then builds the Cues sheet independently once the running order is confirmed. Reordering the show is cutting and pasting rows in Cues only — content data is never touched.

### 3.1 Cues Sheet

The running order. Each row is one operator action — one NEXT press. The single source of truth for show sequence.

| cue_order | cue_type | ref_id | notes |
|---|---|---|---|
| 1 | holding | | Default state — event logo or show title over bg_main |
| 2 | opener | | Plays opener.mp4, crossfades back to bg_main on completion |
| 3 | sponsor_loop | | Sponsor logos rotate until NEXT |
| 4 | nameplate | host_001 | Host introduction |
| 5 | category_title | cat_001 | Category name with optional sparkle sting |
| 6 | shortlist | cat_001 | Entries animate in one by one |
| 7 | highly_commended | cat_001 | Three-phase sting + entry reveal |
| 8 | winner | cat_001 | Winner sting + entry reveal |
| 9 | interval | | Interval video loops until NEXT |
| 10 | category_title | cat_002 | |

**Valid cue_type values:**

| cue_type | description |
|---|---|
| `holding` | Event logo or show title over looping background. Default/startup state. |
| `opener` | Full-screen video with audio, played once. Crossfades back to bg_main on completion. |
| `sponsor_loop` | Sponsor logos rotate indefinitely until NEXT. |
| `nameplate` | Single person: circular photo, name, title. ref_id → People sheet. |
| `category_title` | Category name (+ optional subtitle) animates to centre. Optional play-once sparkle sting. |
| `shortlist` | All entries animate in one by one at stagger interval. ref_id → Categories sheet. |
| `highly_commended` | Three-phase sting (intro/loop/outro) with entry revealed during loop. One entry per cue. |
| `winner` | Same as HC with winner-scale sting assets. |
| `interval` | Interval video loops until NEXT. |
| `clear` | Clears all overlays. Background video continues. |

> **Note:** The Cues sheet is intentionally manual. If a category has no HC, omit that row. Two `winner` rows with the same `cat_id` will step through winner entries in `entry_order` sequence.

### 3.2 Categories Sheet

| column | example | description |
|---|---|---|
| `cat_id` | cat_001 | Unique ID referenced by Cues and Entries sheets. |
| `category_name` | Best technology firm | Primary display name of the category. |
| `category_subtitle` | client service | Optional second line beneath category name at smaller size. Leave blank if not needed. |
| `sponsor_id` | sp_001 | Optional. References Sponsors sheet. If present, sponsor badge appears on all slides for this category. |

### 3.3 Entries Sheet

One row per entry within a category. Theme-specific columns (e.g. `sharpe_ratio`, `return_pct`, `company_name`) are defined in `theme.json` and documented per theme. Universal columns:

| column | values | description |
|---|---|---|
| `entry_id` | e001 | Unique identifier. |
| `cat_id` | cat_001 | Foreign key to Categories sheet. |
| `type` | shortlist / highly_commended / winner | Determines slide type. |
| `display_name` | Acme Corp | Primary display name. Always required. |
| `logo_file` | logos/acme.png | Path relative to assets/. Blank = text fallback. |
| `display_mode` | text / logo / auto | text: always text. logo: logo if available. auto: theme default. |
| `entry_order` | 1 | Sort order within type within category. |

### 3.4 People Sheet

| column | description |
|---|---|
| `person_id` | Unique ID referenced by Cues sheet. |
| `name` | Full display name. |
| `title` | Job title or role. Optional — nameplate renders name-only if absent. |
| `photo_file` | Path to circular-cropped photo. Optional. |

### 3.5 Sponsors Sheet

| column | description |
|---|---|
| `sponsor_id` | Unique ID referenced by Categories sheet. |
| `sponsor_order` | Display sequence within sponsor loop. |
| `display_name` | Fallback text if logo unavailable. |
| `logo_file` | Path to sponsor logo. |
| `label` | Optional loop label text: 'Headline Sponsor', 'Wine Sponsor', etc. |
| `duration_ms` | Per-sponsor display duration. Overrides global `sponsor_slide_duration_ms`. |

---

## 4. Theming System

A theme defines the complete visual and content personality of a show family. It bundles styling, HTML templates, field definitions, layout settings, and theme-owned video assets. Themes are bundled inside `show.exe` — never visible to the client.

### 4.1 Theme Directory Structure

```
web/themes/
  default/
    theme.json
    theme.css
    templates/          ← Per-slide HTML partials for this theme
    assets/             ← Theme-owned sting videos
      category_sting.mp4
      hc_intro.mp4  /  hc_loop.mp4  /  hc_outro.mp4
      winner_intro.mp4  /  winner_loop.mp4  /  winner_outro.mp4
  egr/
    theme.json          ← Logo cards, EGR layout, right-side sponsor badge
    theme.css
    assets/
  hfm_performance/
    theme.json          ← Two-field entries, stat flanking on winner, left badge
    theme.css
    assets/
  hfm_services/
    theme.json          ← Single company names, circle logo cards, star stings
    theme.css
    assets/
```

### 4.2 theme.json Schema

All fields shown; most have sensible defaults and can be omitted:

```json
{
  "display_name": "HFM Services Awards",

  "entry_fields": [
    { "key": "display_name", "label": "Fund",    "css_class": "entry__primary" },
    { "key": "company_name", "label": "Company", "css_class": "entry__secondary" },
    { "key": "sharpe_ratio", "label": "Sharpe",  "css_class": "entry__stat" }
  ],
  "winner_flanking_fields": ["return_pct", "sharpe_ratio"],

  "shortlist_display_mode": "text",
  "hc_display_mode":         "logo",
  "winner_display_mode":     "logo",

  "logo_card_shape": "circle",

  "sponsor_badge_position": "top-left",

  "hc_label_position":     "below",
  "winner_label_position": "below",

  "winner_label_in_sting": false,

  "holding_layout": "title-split",

  "sting_assets": {
    "category":     "themes/hfm_services/assets/category_sting.mp4",
    "hc_intro":     "themes/hfm_services/assets/hc_intro.mp4",
    "hc_loop":      "themes/hfm_services/assets/hc_loop.mp4",
    "hc_outro":     "themes/hfm_services/assets/hc_outro.mp4",
    "winner_intro": "themes/hfm_services/assets/winner_intro.mp4",
    "winner_loop":  "themes/hfm_services/assets/winner_loop.mp4",
    "winner_outro": "themes/hfm_services/assets/winner_outro.mp4"
  }
}
```

**logo_card_shape values:** `rounded-rectangle` (EGR) | `circle` (HFM Services) | `none` (HFM Performance — logos displayed directly)

**sponsor_badge_position values:** `top-left` (HFM) | `top-right` (EGR) | `none`

**hc_label_position / winner_label_position values:** `split` — "HIGHLY" above logo, "COMMENDED" below (EGR) | `below` — full label below as single line (HFM Services)

**holding_layout values:** `logo-centred` (EGR) | `title-left` (HFM Performance) | `title-split` (HFM Services)

**winner_label_in_sting:** if `true`, the WINNER/HC text is baked into the sting video and the app omits its CSS label overlay.

### 4.3 CSS Architecture

| file | purpose |
|---|---|
| `web/styles/base.css` | Layer stack, fullscreen layout, animation keyframes, state classes. Never edited after initial build. |
| `web/themes/{name}/theme.css` | Typography, colours, sizing, logo card styling, slide-specific layout. Edited by designer per theme. |
| `assets/overrides.css` | Empty by default. Available for on-site last-minute fixes. Shipped in client ZIP. |

> **Note:** `overrides.css` is the designated safety valve. On-site changes go here and nowhere else, keeping the original theme intact.

---

## 5. Live Display Architecture

### 5.1 Layer Stack

The live display is a fullscreen composition of five stacked layers. All layers are `position: absolute`, `100vw × 100vh`:

| z-index | layer | contents |
|---|---|---|
| 0 | Background A | Primary looping background `<video>`. |
| 1 | Background B | Second background video. Preloaded and crossfaded in from A. |
| 2 | Effects video | `<video>` with `mix-blend-mode: screen`. Winner/HC stings and sparkle videos rendered against black. Black = transparent under screen blend. |
| 3 | Content overlay | Primary slide content: category name, entries, logos, nameplate. Sits in front of effects so logos are never obscured by sparkles. |
| 4 | Fade overlay | Black `<div>` for fade-to-black transitions. Normally `opacity: 0`. |

> **Note:** The effects layer (2) sits behind the content layer (3) by design. Sparkles and light bursts frame the winner logo — they do not obscure it.

### 5.2 Background Crossfade

Two background video elements (A and B) are always in the DOM. When a new background is needed: B loads and begins playing; A fades `opacity 1→0` while B fades `0→1` over `crossfade_duration_ms`. Roles then swap. The audience sees a continuous moving background throughout the show regardless of how many distinct background videos are used.

### 5.3 Screen Blend Mode Effects

`CSS mix-blend-mode: screen` on a `<video>` element is fully supported in Chromium (Chrome/Edge). Black pixels (RGB 0,0,0) are fully transparent. White and bright additive colours composite over the layers below. All effect videos — sparkles, light bursts, star fields, sunbursts — are rendered against pure black in the video authoring tool. Standard H.264 MP4, no alpha channel required.

If hardware acceleration causes dropped frames on a specific machine, apply `will-change: transform` to the effects video element to force correct GPU compositing.

### 5.4 Three-Phase Sting System

HC and winner reveals use three video files to achieve a looping halo effect that sustains for as long as the recipient needs to reach the stage:

| phase | file | behaviour |
|---|---|---|
| Intro | `hc_intro.mp4` | Plays once. Sparks/light grows from centre. On `ended`, immediately starts Loop. |
| Loop | `hc_loop.mp4` | Loops indefinitely. Sustains the effect framing the logo. Operator controls duration. |
| Outro | `hc_outro.mp4` | Plays once on NEXT. Effect shrinks and fades to black. Under screen blend, black = transparent. No additional CSS fade needed. |

Intro→Loop transition uses a single-frame crossfade (~16ms) to hide the seam. The entry logo or name appears on the Content layer at the start of the Loop phase. The same three-file system applies to winner stings with separately authored, larger-scale assets.

### 5.5 Video Duration Detection

The Python launcher pre-scans all referenced video files on startup using metadata-only reads and serialises durations to `video_durations.json`. JavaScript loads this on startup and uses it to time precise fade-outs — the opener begins crossfading back to `bg_main` at `duration - opener_fade_out_ms`, producing a seamless stylistic continuation.

---

## 6. Slide Types, Templates & Reference Examples

Each slide type is a self-contained HTML partial in `web/themes/{name}/templates/`. Templates contain structure and CSS classes only. JavaScript populates placeholders; CSS handles all visual styling.

Three show families are illustrated: **EGR Europe Awards**, **HFM APAC Performance Awards**, and **HFM Hedge Fund Services Awards**.

### 6.1 Holding Slide

The default state of the live display. Shown on startup and whenever no other content is active. Three layout variants defined by `holding_layout` in `theme.json`:

| holding_layout value | description |
|---|---|
| `logo-centred` | Event logo image centred on screen over looping background. EGR. |
| `title-left` | Publisher logo top-left + show title as large text below it, left-aligned. HFM Performance. |
| `title-split` | Publisher logo + sub-brand block top-left, show title top-right as large text. HFM Services. |

The `title-split` variant supports `publisher_name`, `publisher_subbrand`, and a horizontal rule separator between them, all configured in `show.json`.

**Reference images:** `holding.JPG` (EGR — logo-centred) • `holding.JPG` (HFM Services — title-split)

### 6.2 Nameplate Slide

Single person introduction. Used for hosts, presenters, and special guests. Layout is consistent across all themes: circular photo left of centre, name and title vertically centred to its right. Title field is optional — if absent, only the name is shown.

**Reference image:** `name.JPG`

### 6.3 Category Title Slide

Category name animates to the centre of the screen. An optional play-once sparkle sting (`category_sting.mp4` from theme assets) plays simultaneously on the effects layer in screen blend mode — typically 3–5 seconds. After the sting, the category name remains on screen until NEXT. NEXT causes the name to animate upward to its header position, making room for the shortlist below.

An optional `category_subtitle` appears at smaller size directly below the category name, carried through to shortlist and winner slides.

If a `sponsor_id` is set on the category, the sponsored variant is used: the sponsor logo or "Presented by" block appears according to the theme's `sponsor_badge_position` and template.

**Reference images:** `category.JPG` (EGR — region label above category name, horizontal rule) • `category_subtitled.JPG` (HFM Performance — category + subtitle centred) • `sponsored_category.JPG` (EGR — "Presented by" sponsor inline below category name)

### 6.4 Shortlist Slide

All nominated entries animate in one by one with `shortlist_stagger_ms` delay (default 500ms). Category name (and subtitle if present) appears at top in its animated header position.

Each entry renders as text, logo card, or mixed depending on `display_mode` and theme. Logo cards use the shape defined by `logo_card_shape`: `rounded-rectangle` (EGR), `circle` (HFM Services), or `none` for direct display.

For text shortlists with two `entry_fields` (e.g. HFM Performance: fund name + company name), the primary field displays large and the secondary at smaller, lighter weight below it.

Layout adapts to entry count. Theme CSS defines grid breakpoints: single-column centred for small lists, two columns above a configurable threshold, and compressed sizing for very large shortlists (15–20 entries).

**Reference images:**
- `shortlist_6.JPG` — EGR logo shortlist, 6 entries, 2×3 card grid
- `shortlist_12.JPG` — EGR logo shortlist, 12 entries, 2×6 card grid
- `shortlist.JPG` — HFM Performance text shortlist, small count, single column
- `shortlist_with_subtitle.JPG` — HFM Performance with subtitle, two-column
- `shortlist_no_subtitle.JPG` — HFM Services, plain centred names
- `shortlist_subtitled_full.JPG` — HFM Performance large shortlist, fund + company two-column
- `sponsored_shortlist.JPG` — EGR sponsored shortlist, badge top-right

### 6.5 Highly Commended Slide

One HC entry per cue. Three-phase sting (intro / loop / outro) frames the entry logo or name. Operator presses NEXT when the recipient has collected their award, triggering the outro.

`hc_label_position` in `theme.json` controls label placement:
- `split` — "HIGHLY" above logo card, "COMMENDED" below (EGR)
- `below` — "HIGHLY COMMENDED" as single line beneath logo card (HFM Services)

Background crossfades to `bg_hc` at the start of this cue. Effects layer plays star/spark video in screen blend mode. Logo card appears on content layer within the visual frame.

**Reference images:** `hc.JPG` (EGR — rounded-rectangle card, split label) • `HC.jpg` (HFM Services — circular card, sunburst, label below)

### 6.6 Winner Slide

Identical flow to Highly Commended but uses `winner_intro/loop/outro` assets at greater scale and intensity.

For HFM Performance theme, the winner slide uses the `winner_flanking_fields` layout: Return % and Sharpe ratio appear as flanking stat blocks (label above, large number below) to the left and right of the centred logo card. This is specific to HFM Performance `theme.json`.

`winner_label_in_sting` controls whether the app renders the WINNER label as a CSS overlay or relies on the sting video to contain it. HFM Services uses sting-baked text; EGR and HFM Performance use CSS labels.

**Reference images:**
- `winner.JPG` — EGR, rounded-rectangle card, CSS WINNER label above
- `winner.jpg` — HFM Services, circular card, gold sunburst, WINNER baked into sting
- `winner_subtitled.JPG` — HFM Performance, flanking stats (Return %, Sharpe), sponsor badge top-left
- `sponsored_winner.JPG` — EGR sponsored winner, badge top-right

### 6.7 Sponsor Loop

Sponsor logos rotate over the looping background until NEXT. Each sponsor displays for its configured duration, with crossfade or slide transition between entries (defined in `theme.css`). An optional text label ("Headline Sponsor", "Wine Sponsor") overlays each logo. The loop wraps indefinitely.

### 6.8 Opener, Interval & Clear

**Opener:** Full-screen video with audio played once. Begins crossfading back to `bg_main` at `duration - opener_fade_out_ms`. On completion waits for NEXT.

**Interval:** Interval video loops until NEXT. Falls back to `bg_main` if no interval video is configured.

**Clear:** Removes all content overlays. Background video continues. Used between sequences where no content should be visible.

---

## 7. Control Interface

### 7.1 Layout

| panel | contents |
|---|---|
| Header bar | Show title (from show.json). Current wall-clock time. Connection status indicator (green/red). |
| Left — Cue List | Full scrollable cue list. Current cue highlighted. Completed cues dimmed. Click any cue to jump (confirmation dialog prevents accidents). |
| Centre — Now / Next | Large display of active cue label and preview of next cue. Operator's primary focus during show. |
| Right — Detail Panel | Full entry list for current category: names, logo thumbnails, display mode, type, theme-specific fields. Operator notes visible here only. |
| Bottom bar | BACK button left. Large NEXT button right. Label beneath NEXT shows what the next press will do. |

### 7.2 NEXT Button

- Full remaining width of bottom bar, minimum 80px height.
- Label beneath always shows next action: "Show Shortlist", "Reveal Winner", "Play Interval".
- **Spacebar triggers NEXT** — the operator's primary physical control.
- 300ms debounce to prevent double-firing. Silent — no visual indication.

### 7.3 Navigation — gotoCue(index)

All navigation routes through a single `gotoCue(index)` function:
- **BACK** = `gotoCue(current - 1)`
- **Jump to cue** = `gotoCue(n)`
- Jumping more than one cue shows a confirmation dialog. Single-step back does not.
- Going back re-sends the display instruction for that cue point — background videos restart, stings do not replay.

### 7.4 Connection Status & State Persistence

The control tab sends `PING` every 5 seconds; the live tab responds with `PONG`.
- 🟢 Green = connected (PONG within 10s)
- 🔴 Red = disconnected

Full show state is written to `localStorage` on every cue advance. If the control tab is refreshed it recovers its position automatically and sends `SYNC_RESPONSE` to the live tab.

---

## 8. BroadcastChannel Protocol

All inter-tab communication uses the BroadcastChannel API on channel name `'upstage'`. Both tabs are same-origin (`http://localhost:PORT`). The control tab is the single source of truth. The live tab is a pure renderer.

| command | direction | effect |
|---|---|---|
| `SHOW_STATE` | control → live | Full cue state: type, content fields, bg src, effects src, display mode. Live tab renders. |
| `PLAY_EFFECTS` | control → live | src, blend_mode ('screen'), loop bool. |
| `STOP_EFFECTS` | control → live | Stops and hides effects layer. |
| `CROSSFADE_BG` | control → live | src, duration_ms. |
| `EFFECTS_ENDED` | live → control | Non-looping effects video ended. Control auto-advances phase. |
| `PING / PONG` | both | Keepalive, 5s interval. |
| `SYNC_REQUEST` | live → control | Sent by live tab on load or refresh. |
| `SYNC_RESPONSE` | control → live | Full current state snapshot. |

---

## 9. Repository File Structure

```
upstage/
  launcher.py
  requirements.txt          ← openpyxl only
  build/
    build_windows.bat
    build_mac.sh
  web/
    control.html  /  live.html
    control.js              ← Show state machine, cue navigation, BroadcastChannel send
    live.js                 ← BroadcastChannel receive, layer management, video control
    shared.js               ← Message constants, shared utilities
    styles/
      base.css              ← Layer stack, keyframes, fullscreen layout
    themes/
      default/  egr/  hfm_performance/  hfm_services/
        theme.json  /  theme.css  /  assets/  /  templates/
          holding.html  nameplate.html  category_title.html
          shortlist.html  highly_commended.html  winner.html
          sponsor_loop.html  opener.html  interval.html
  sample/
    show.xlsx  /  assets/show.json  /  assets/overrides.css
```

---

## 10. Error Handling & Resilience

| scenario | behaviour |
|---|---|
| Logo file not found | Fall back to text. Warning in control detail panel. Show continues. |
| Video file not found | Black for that video slot. Error in control panel. Show continues. |
| `show.xlsx` not found | Launcher displays error dialog and exits. |
| `show.json` not found | Use all defaults. Warning logged. Show continues. |
| Malformed XLSX row | Skip row. Warning logged. Show continues with remaining data. |
| Theme not found | Fall back to default theme. Error logged. |
| Live tab closed/crashed | Disconnected indicator shown. On reopen, `SYNC_REQUEST` triggers full recovery. |
| Control tab refreshed | Recovers from localStorage. Sends `SYNC_RESPONSE` to live tab. |
| Effects video ended unexpectedly | `EFFECTS_ENDED` allows control to handle gracefully. |
| All ports in use | Display error dialog and exit. |

---

## 11. Non-Goals (v1.0 Explicit Out of Scope)

- Network or multi-machine operation.
- Audio mixing or control.
- Confidence monitors or stage manager screens beyond the two-window setup.
- Built-in video editing, trimming, or encoding.
- Cloud sync or remote editing.
- PDF or printed running order export.
- Built-in XLSX editor.
- Undo beyond single-step BACK.
- Multiple simultaneous HC entries on one slide.

---

## 12. Remaining Open Questions

| # | question |
|---|---|
| OQ-1 | When the operator presses NEXT during `hc_loop` or `winner_loop`, should the outro play immediately, or should there be a minimum loop duration to prevent accidental cut-off of a very brief loop? |
| OQ-2 | Shortlist layout for very large entry counts (15–20): auto-scale font size via CSS viewport units, scroll, or paginate? Recommend auto-scale — confirm. |
| OQ-3 | Category sparkle sting: if the theme provides no `category_sting` asset, the category name simply animates in with no sting. Confirm this is acceptable. |
| OQ-4 | Sponsor loop: should the loop show a "Presented by" text label above the logo in the loop rotation, or is that label only used on the sponsored category title slide? |

---

*— End of Document —*
