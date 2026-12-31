# WCAG 2.2 Rules — Plain-Language Reference

A simple reference of every **WCAG 2.2** success criterion (rule), written in easy language,
with notes on **how to check** each one and **whether a program can test it automatically**.
This file is the rule base for the future WCAG page-scanner tool.

**Sources**
- W3C — WCAG 2.2 Recommendation (12 Dec 2024): https://www.w3.org/TR/WCAG22/ (official wording and thresholds)
- WebAIM — New in WCAG 2.2: https://webaim.org/standards/wcag/wcag22 (plain-language wording of the 9 new rules)
- GOV.UK Service Manual — Understanding WCAG 2.2: https://www.gov.uk/service-manual/helping-people-to-use-your-service/understanding-wcag (practical guidance, required level)

> This is a simplified summary, not the official standard. When in doubt, the W3C text wins.

---

## 1. Basics

### 1.1 Structure of WCAG 2.2

```
4 Principles  (POUR: Perceivable, Operable, Understandable, Robust)
  └─ 13 Guidelines  (e.g. 1.4 Distinguishable)
       └─ 86 Success Criteria (the testable rules, e.g. 1.4.3 Contrast)
            └─ each has a Level: A, AA or AAA
```

| Principle | Plain meaning |
|---|---|
| **1. Perceivable** | People can see, hear or otherwise sense all content (text alternatives, captions, contrast, resizable layout). |
| **2. Operable** | People can use every control, whether by mouse, keyboard, touch or voice, and have enough time to do it. |
| **3. Understandable** | Content and behaviour are clear and predictable, and forms help people avoid and fix mistakes. |
| **4. Robust** | The code works reliably with browsers and assistive technology such as screen readers. |

### 1.2 Conformance levels

| Level | Meaning | Count in 2.2 |
|---|---|---|
| **A** | Minimum. Without these, some people cannot use the page at all. | 31 |
| **AA** | The usual legal and industry target (UK public sector requires **WCAG 2.2 AA** = all A + AA rules). | 24 |
| **AAA** | Highest. W3C does **not** recommend requiring AAA for whole sites, because some content cannot meet it. | 31 |

**Conformance rules (W3C §5):**
1. **Full pages.** The whole page must pass. You cannot leave a section out.
2. **Complete processes.** In a multi-step flow (such as checkout), every step must pass.
3. **Accessibility-supported.** Only rely on technology that assistive technology supports.
4. **Non-interference.** Even content you don't rely on must not break the page. Rules **1.4.2, 2.1.2, 2.2.2 and 2.3.1** apply to *all* content on the page.

### 1.3 What changed in 2.2
- **9 new rules** (marked **🆕** below): 2.4.11, 2.4.12, 2.4.13, 2.5.7, 2.5.8, 3.2.6, 3.3.7, 3.3.8, 3.3.9.
- **1 rule removed:** 4.1.1 Parsing (obsolete; browsers and assistive technology no longer parse HTML themselves). Only test it if a policy still requires WCAG 2.0/2.1.

### 1.4 Legend for the tables

| Column | Meaning |
|---|---|
| **Level** | A / AA / AAA |
| **Auto?** | **Auto**: a program can reliably detect failures. **Partial**: a program can flag likely problems, but a human must confirm. **Manual**: needs human judgement or interaction. |
| **How to check** | What a tester or program looks for. Starts with code-level checks where possible. |

---

## 2. Principle 1 — Perceivable

### Guideline 1.1 Text Alternatives

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 1.1.1 | Non-text Content | A | Every image, icon, chart or other non-text item has a text alternative that gives the same information. Decorative images are hidden from screen readers. Controls get a name that says what they do. CAPTCHAs describe their purpose and offer another form (e.g. audio). | `<img>` without `alt`; `<input type="image">`, `<area>` without `alt`; `<svg>`/icons with no accessible name; `role="img"` without a label; file-name or "image" as alt text. Human checks that alt text is *meaningful*. | Partial |

### Guideline 1.2 Time-based Media (audio and video)

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 1.2.1 | Audio-only and Video-only (Prerecorded) | A | Recorded audio-only content (e.g. podcast) has a transcript. Recorded video with no sound has a text description or an audio track. | Find `<audio>`, `<video>`, embedded players; look for a nearby transcript link. Human confirms it is complete. | Manual |
| 1.2.2 | Captions (Prerecorded) | A | Recorded videos with sound have captions. | `<video>` without `<track kind="captions">` (or player captions). Human checks accuracy. | Partial |
| 1.2.3 | Audio Description or Media Alternative (Prerecorded) | A | Recorded videos have audio description *or* a full text alternative of what is shown. | Look for description track / transcript. Human judgement. | Manual |
| 1.2.4 | Captions (Live) | AA | Live video with sound has real-time captions. | Human check during live stream. | Manual |
| 1.2.5 | Audio Description (Prerecorded) | AA | Recorded videos have audio description of important visual information. | `<track kind="descriptions">` or described version. Human judgement. | Manual |
| 1.2.6 | Sign Language (Prerecorded) | AAA | Recorded videos with sound offer sign language interpretation. | Human check. | Manual |
| 1.2.7 | Extended Audio Description (Prerecorded) | AAA | If there aren't enough pauses for audio description, the video pauses so description can be added. | Human check. | Manual |
| 1.2.8 | Media Alternative (Prerecorded) | AAA | All recorded video (with or without sound) has a full text alternative (like a script). | Human check. | Manual |
| 1.2.9 | Audio-only (Live) | AAA | Live audio-only content (e.g. live radio) has a text alternative such as live captions. | Human check. | Manual |

### Guideline 1.3 Adaptable

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 1.3.1 | Info and Relationships | A | Structure that is shown visually (headings, lists, tables, form labels, groups) is also in the code, so screen readers know it too. | Headings use `<h1>`–`<h6>`; lists use `<ul>/<ol>`; data tables have `<th>`/`scope`; inputs have `<label for>` or `aria-labelledby`; radio groups in `<fieldset>`+`<legend>`; landmarks present; no skipped heading levels; no "fake" headings (bold `<div>` text). | Partial |
| 1.3.2 | Meaningful Sequence | A | The order in the code (reading order) makes sense, even if CSS moves things around visually. | Compare DOM order vs visual order; look for CSS `order`, absolute positioning, layout tables. | Partial |
| 1.3.3 | Sensory Characteristics | A | Instructions don't depend only on shape, colour, size, position or sound ("click the round button on the right"). | Search text for phrases like "on the right", "the red button", "round icon", "below". Human confirms. | Partial |
| 1.3.4 | Orientation | AA | The page works in both portrait and landscape, unless one is truly essential (e.g. piano app). | Look for CSS/JS that locks orientation (`@media (orientation)` hiding content, `screen.orientation.lock`). Rotate the device. | Partial |
| 1.3.5 | Identify Input Purpose | AA | Form fields asking for personal info (name, email, phone, address…) say what they are in code, so browsers can autofill. | Personal-data `<input>`s have a valid `autocomplete` value (e.g. `name`, `email`, `tel`, `street-address`). | Partial |
| 1.3.6 | Identify Purpose | AAA | The purpose of controls, icons and page regions is in the code (e.g. landmarks, ARIA), so tools can personalise them. | Landmarks (`<nav>`, `<main>`, `<header>`…) and identifiable icons. | Partial |

### Guideline 1.4 Distinguishable

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 1.4.1 | Use of Color | A | Colour is not the only way to show information (e.g. errors only in red, links only shown by colour). | Links inside text that differ only by colour (no underline) and have <3:1 contrast with surrounding text; required/error states shown only by colour. | Partial |
| 1.4.2 | Audio Control | A | If sound plays automatically for more than 3 seconds, there is a way to pause/stop it or change its volume. | `<audio autoplay>` / `<video autoplay>` without `muted`; check for controls. | Partial |
| 1.4.3 | Contrast (Minimum) | AA | Text has enough contrast with its background: **4.5:1** normal text, **3:1** large text (≥24px, or ≥18.66px bold). Logos and disabled controls are exempt. | Compute contrast of text colour vs background colour for every text node. Text over images/gradients needs human check. | Auto (mostly) |
| 1.4.4 | Resize Text | AA | Text can be zoomed to **200%** without losing content or function. | Zoom browser to 200%; look for cut-off/overlapping text. Flag fixed-height containers with `overflow:hidden`, `maximum-scale=1` / `user-scalable=no` in viewport meta. | Partial |
| 1.4.5 | Images of Text | AA | Use real text, not pictures of text (logos are OK). | Images containing text (OCR can help). Human confirms. | Partial |
| 1.4.6 | Contrast (Enhanced) | AAA | Stronger contrast: **7:1** normal text, **4.5:1** large text. | Same as 1.4.3 with higher thresholds. | Auto (mostly) |
| 1.4.7 | Low or No Background Audio | AAA | Recorded speech has no background sound, or it can be turned off, or it is at least **20 dB** quieter than the speech. | Human/audio analysis. | Manual |
| 1.4.8 | Visual Presentation | AAA | For blocks of text: user can pick colours; lines ≤ **80 characters** (40 for CJK); text not fully justified; line spacing ≥ **1.5**, paragraph spacing ≥ 1.5× line spacing; 200% zoom without horizontal scrolling. | Check `text-align: justify`, `line-height`, container width in characters. | Partial |
| 1.4.9 | Images of Text (No Exception) | AAA | Pictures of text only for decoration or where truly essential (logos). | Same as 1.4.5, stricter. | Partial |
| 1.4.10 | Reflow | AA | At a width of **320 CSS px** (= 1280px at 400% zoom), content fits without scrolling sideways and nothing is lost. Maps, data tables, diagrams etc. are exempt. | Render page at 320px viewport width; detect horizontal scrollbar / overflowing elements. | Partial |
| 1.4.11 | Non-text Contrast | AA | Borders of inputs/buttons, focus rings, icons and important parts of charts have **3:1** contrast against neighbouring colours. | Compute contrast of input borders, icon colours, focus outlines vs background. | Partial |
| 1.4.12 | Text Spacing | AA | Nothing breaks when users increase spacing to: line height **1.5×** font size, paragraph spacing **2×**, letter spacing **0.12×**, word spacing **0.16×**. | Inject the spacing CSS and check for clipped/overlapping text (fixed heights, `overflow:hidden`). | Partial |
| 1.4.13 | Content on Hover or Focus | AA | Tooltips/popups that appear on hover or focus can be **dismissed** (e.g. Esc) without moving the mouse, can be **hovered** over themselves, and **stay** until dismissed or no longer relevant. | Trigger hover/focus popups; test Esc, move pointer onto popup. | Manual |

---

## 3. Principle 2 — Operable

### Guideline 2.1 Keyboard Accessible

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 2.1.1 | Keyboard | A | Everything can be done with a keyboard alone (no mouse needed). Exception: things that need a drawn path, such as freehand drawing. | Clickable `<div>`/`<span>` (onclick) without `tabindex` and key handlers; `tabindex="-1"` on interactive items; tab through the page manually. | Partial |
| 2.1.2 | No Keyboard Trap | A | Keyboard focus never gets stuck. You can always Tab/Shift+Tab or Esc out (or are told how). | Tab through every component, especially modals, embedded players and iframes. | Manual |
| 2.1.3 | Keyboard (No Exception) | AAA | Everything works by keyboard, with no exceptions. | Manual keyboard test. | Manual |
| 2.1.4 | Character Key Shortcuts | A | Single-key shortcuts (e.g. pressing "s") can be turned off, changed to include Ctrl/Alt, or only work when that component has focus. | Search JS for `keydown`/`keypress` handlers on single printable keys at document level. | Partial |

### Guideline 2.2 Enough Time

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 2.2.1 | Timing Adjustable | A | Time limits can be turned off, adjusted (to at least **10×**), or extended (warning + at least **20 seconds** to extend with a simple action, at least 10 times). Exceptions: real-time events (auctions), essential limits, limits over **20 hours**. | `<meta http-equiv="refresh">` with a delay; session timeout scripts. Human checks warnings. | Partial |
| 2.2.2 | Pause, Stop, Hide | A | Anything that moves, blinks or scrolls automatically for more than **5 seconds** (carousels, tickers, animations) can be paused, stopped or hidden. Auto-updating content can also be paused or controlled. | `<marquee>`, `<blink>`, autoplay carousels, CSS animations with `infinite`; look for pause buttons. | Partial |
| 2.2.3 | No Timing | AAA | There are no time limits at all (except live events and non-interactive video). | Human check. | Manual |
| 2.2.4 | Interruptions | AAA | Users can postpone or turn off interruptions (pop-ups, updates), except emergencies. | Human check. | Manual |
| 2.2.5 | Re-authenticating | AAA | If your login session expires, you can log in again and continue without losing data. | Human check. | Manual |
| 2.2.6 | Timeouts | AAA | Users are warned how long they can be inactive before losing data, unless data is kept for more than **20 hours**. | Human check. | Manual |

### Guideline 2.3 Seizures and Physical Reactions

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 2.3.1 | Three Flashes or Below Threshold | A | Nothing flashes more than **3 times per second**, unless the flash is small/dim enough to stay below the general and red flash thresholds (roughly under 25% of a 10° field of view). | Video/animation analysis (e.g. PEAT tool). | Manual |
| 2.3.2 | Three Flashes | AAA | Nothing flashes more than 3 times per second, whatever its size. | Same as above, stricter. | Manual |
| 2.3.3 | Animation from Interactions | AAA | Motion animation caused by user actions (parallax, zoom effects) can be turned off, unless essential. | Check CSS for `@media (prefers-reduced-motion)` support; human check. | Partial |

### Guideline 2.4 Navigable

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 2.4.1 | Bypass Blocks | A | There is a way to skip repeated content like menus, such as a "Skip to main content" link or proper landmarks/headings. | Look for a skip link pointing to a valid target, or `<main>` landmark / headings. | Partial |
| 2.4.2 | Page Titled | A | Every page has a `<title>` that describes its topic or purpose. | Missing or empty `<title>` = fail (auto). Generic titles like "Untitled" or "Home" on every page = human check. | Partial |
| 2.4.3 | Focus Order | A | When tabbing, focus moves in a logical order that keeps meaning. | Positive `tabindex` values (>0) are a red flag; tab through manually. | Partial |
| 2.4.4 | Link Purpose (In Context) | A | You can tell where a link goes from its text, or from its text plus surrounding sentence/list/table cell. | Empty links (no text/name); links like "click here", "read more", "here" with no context; image links without alt. | Partial |
| 2.4.5 | Multiple Ways | AA | There is more than one way to find a page within a site (e.g. menu + search, or sitemap). Steps in a process are exempt. | Look for search form, sitemap, nav menu. Site-level check. | Manual |
| 2.4.6 | Headings and Labels | AA | Headings and labels clearly describe their topic or purpose. | Empty headings/labels (auto); duplicate or vague headings (human). | Partial |
| 2.4.7 | Focus Visible | AA | When using the keyboard, you can always see which element has focus. | CSS `outline: none` / `outline: 0` on `:focus` without a replacement style; tab through manually. | Partial |
| 2.4.8 | Location | AAA | You can tell where you are in the site (breadcrumbs, highlighted current menu item). | Look for breadcrumbs / `aria-current`. | Partial |
| 2.4.9 | Link Purpose (Link Only) | AAA | Every link makes sense from its text alone. | Generic link text detection. | Partial |
| 2.4.10 | Section Headings | AAA | Headings are used to organise sections of content. | Long text blocks without headings. | Partial |
| 2.4.11 | Focus Not Obscured (Minimum) 🆕 | AA | When an element gets keyboard focus, it is not **completely** hidden by other content you created (sticky headers/footers, cookie banners, chat widgets). | Tab through page with sticky/fixed elements present; check focused element's box vs `position: fixed/sticky` overlays. | Partial |
| 2.4.12 | Focus Not Obscured (Enhanced) 🆕 | AAA | When an element gets keyboard focus, **no part** of it is hidden. | Same as 2.4.11, stricter. | Partial |
| 2.4.13 | Focus Appearance 🆕 | AAA | The focus indicator is big enough: at least the area of a **2 CSS px** outline around the element, with **3:1** contrast between focused and unfocused states. (For a rectangle: area ≥ width×4 + height×4.) | Compare element styles focused vs unfocused; compute indicator area and contrast. | Partial |

### Guideline 2.5 Input Modalities

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 2.5.1 | Pointer Gestures | A | Anything that needs multi-finger gestures (pinch) or drawn paths (swipe patterns) can also be done with a single tap/click. | Look for touch/gesture handlers; check for button alternatives. | Manual |
| 2.5.2 | Pointer Cancellation | A | Actions happen when you **release** the click/tap (not on press), so you can slide off to cancel. Or there is undo. | Search for actions on `mousedown`/`touchstart`/`pointerdown`. | Partial |
| 2.5.3 | Label in Name | A | The accessible name of a control **contains** its visible text (so voice users can say "click Search"). | Compare visible text with `aria-label`/accessible name; fail if visible text is not included. | Auto (mostly) |
| 2.5.4 | Motion Actuation | A | Features triggered by shaking or tilting the device can also be done with normal controls, and motion can be turned off. | Search JS for `devicemotion`/`deviceorientation`. | Partial |
| 2.5.5 | Target Size (Enhanced) | AAA | Click/tap targets are at least **44×44 CSS px** (exceptions: inline links in text, equivalent larger control exists, browser default controls, essential). | Measure bounding box of interactive elements. | Auto (mostly) |
| 2.5.6 | Concurrent Input Mechanisms | AAA | The site doesn't block any input method (e.g. allows both touch and mouse/keyboard). | Human check. | Manual |
| 2.5.7 | Dragging Movements 🆕 | AA | Anything done by dragging (sliders, drag-and-drop lists, maps) can also be done with single clicks/taps, unless dragging is essential. | Find draggable elements (`draggable`, drag libraries, sliders); check for click/button alternative. | Partial |
| 2.5.8 | Target Size (Minimum) 🆕 | AA | Click/tap targets are at least **24×24 CSS px**. A smaller target is OK if a 24px circle centred on it doesn't touch another target (enough spacing), if there's an equivalent control that passes, if it's inline in text, if it's a browser default control, or if the size is essential/legally required. | Measure bounding boxes of all interactive elements; for small ones, check spacing to neighbours. | Auto (mostly) |

---

## 4. Principle 3 — Understandable

### Guideline 3.1 Readable

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 3.1.1 | Language of Page | A | The page's main language is set in code. | `<html>` has a valid `lang` attribute (e.g. `lang="en"`). Missing/invalid = fail. | Auto |
| 3.1.2 | Language of Parts | AA | Passages in a different language are marked with their own `lang`. (Names, technical terms and common borrowed words are exempt.) | Language detection on text blocks vs declared `lang`. Human confirms. | Partial |
| 3.1.3 | Unusual Words | AAA | Jargon, idioms and unusual words have definitions available (glossary, inline). | Human check. | Manual |
| 3.1.4 | Abbreviations | AAA | Abbreviations have their full form available (first use, `<abbr title>`, glossary). | Detect uppercase acronyms without expansion. | Partial |
| 3.1.5 | Reading Level | AAA | If text needs more than lower-secondary reading level (~age 12–14), offer a simpler version or summary. | Readability score (e.g. Flesch-Kincaid). | Partial |
| 3.1.6 | Pronunciation | AAA | Where meaning depends on pronunciation, it is provided. | Human check. | Manual |

### Guideline 3.2 Predictable

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 3.2.1 | On Focus | A | Just moving focus onto something doesn't cause a big change (new page, popup, form submit). | `onfocus` handlers that navigate/submit/open windows; manual tab test. | Partial |
| 3.2.2 | On Input | A | Changing a setting (selecting a dropdown option, ticking a box) doesn't automatically cause a big change, unless users were told beforehand. | `<select onchange>` that navigates/submits; forms without submit buttons. | Partial |
| 3.2.3 | Consistent Navigation | AA | Menus and navigation repeated across pages appear in the same order every time. | Compare nav structure across multiple pages (multi-page scan). | Partial |
| 3.2.4 | Consistent Identification | AA | Things that do the same job are labelled the same way across pages (e.g. search icon always "Search"). | Compare labels of same components across pages. | Partial |
| 3.2.5 | Change on Request | AAA | Big changes only happen when the user asks, or users can turn automatic changes off. | Links opening new windows without warning (`target="_blank"`), auto-redirects. | Partial |
| 3.2.6 | Consistent Help 🆕 | A | If help (contact details, contact form, chat, FAQ/help link) is repeated on multiple pages, it appears in the same relative place each time. | Compare position/order of help links across pages (multi-page scan). | Partial |

### Guideline 3.3 Input Assistance

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| 3.3.1 | Error Identification | A | When a form error is detected, the field in error is identified and the error is described in text (not just a red border). | Submit invalid form; check error text and `aria-invalid`/`aria-describedby`. | Manual |
| 3.3.2 | Labels or Instructions | A | Fields that need input have labels or instructions (e.g. date format, required fields). | Inputs with no label (or placeholder-only label); required fields not indicated. | Partial |
| 3.3.3 | Error Suggestion | AA | When an error is detected and a fix is known, the site suggests it ("Enter a date like 31/12/2026"), unless that harms security. | Submit invalid data; review messages. | Manual |
| 3.3.4 | Error Prevention (Legal, Financial, Data) | AA | For legal, financial, data-changing or test submissions, the user can **undo**, the input is **checked** for errors, or there is a **review/confirm** step. | Human check of checkout/delete/submit flows. | Manual |
| 3.3.5 | Help | AAA | Context-sensitive help is available (hints, help text near fields). | Human check. | Manual |
| 3.3.6 | Error Prevention (All) | AAA | Same as 3.3.4, but for **all** form submissions. | Human check. | Manual |
| 3.3.7 | Redundant Entry 🆕 | A | In one process, users aren't asked to type the same information twice. It is filled in automatically or can be selected (e.g. "billing same as delivery address"). Exceptions: re-entry is essential (e.g. memory game), needed for security (e.g. confirm password), or old info is no longer valid. | Walk through multi-step forms. | Manual |
| 3.3.8 | Accessible Authentication (Minimum) 🆕 | AA | Logging in doesn't require a "cognitive test" (remembering a password, solving a puzzle, transcribing characters) unless there is an alternative method, a helper (password managers, **copy-paste allowed**), object recognition ("pick the cars"), or recognising your own content. | Login fields blocking paste (`onpaste="return false"`), `autocomplete="off"` on password fields, text-transcription CAPTCHAs. | Partial |
| 3.3.9 | Accessible Authentication (Enhanced) 🆕 | AAA | Same as 3.3.8, but object-recognition and personal-content tests are **not** allowed as exceptions. | Same as 3.3.8, stricter. | Partial |

---

## 5. Principle 4 — Robust

### Guideline 4.1 Compatible

| ID | Rule | Level | What it means (plain language) | How to check | Auto? |
|---|---|---|---|---|---|
| ~~4.1.1~~ | ~~Parsing~~ | Removed | **Obsolete and removed in WCAG 2.2.** (In 2.0/2.1 it required valid, well-formed HTML, such as no duplicate IDs.) Still worth flagging duplicate IDs as a *best practice*, because they break `label for` / ARIA references. | Optional: duplicate `id` values, unclosed tags. | Auto |
| 4.1.2 | Name, Role, Value | A | Every control (links, buttons, form fields, custom widgets) has a name and role that assistive technology can read, and its states (checked, expanded, selected) are exposed and updated. | Buttons/links with no accessible name; form fields with no name; custom widgets with no `role`; invalid ARIA roles/attributes; `aria-expanded`/`aria-checked` missing on toggles; iframes without `title`. | Partial |
| 4.1.3 | Status Messages | AA | Status messages ("Added to cart", "5 results found", errors) are announced by screen readers without moving focus. | Dynamic message containers should use `role="status"`, `role="alert"` or `aria-live`. Human checks each message. | Partial |

---

## 6. Quick Reference — Numbers a Program Can Test

| Rule | Threshold |
|---|---|
| 1.4.2 Audio Control | Auto-playing audio > **3 seconds** needs pause/stop/volume |
| 1.4.3 Contrast (Min) | **4.5:1** normal text; **3:1** large text |
| 1.4.6 Contrast (Enhanced) | **7:1** normal text; **4.5:1** large text |
| Large text definition | ≥ **18pt (24px)** regular, or ≥ **14pt (≈18.66px) bold** |
| Contrast formula | (L1 + 0.05) / (L2 + 0.05), L = relative luminance; range 1:1 to 21:1 |
| 1.4.4 Resize Text | Works at **200%** zoom |
| 1.4.7 Background Audio | Background ≥ **20 dB** quieter than speech |
| 1.4.8 Visual Presentation | ≤ **80** chars/line (40 CJK); line spacing ≥ **1.5** |
| 1.4.10 Reflow | **320 CSS px** wide / **256 CSS px** high, with no 2-direction scrolling |
| 1.4.11 Non-text Contrast | **3:1** for UI components and graphics |
| 1.4.12 Text Spacing | line-height **1.5×**, paragraph **2×**, letter **0.12×**, word **0.16×** font size |
| 2.2.1 Timing Adjustable | Extend ≥ **10×**; **20 s** warning; limits > **20 hours** exempt |
| 2.2.2 Pause, Stop, Hide | Moving content lasting > **5 seconds** |
| 2.3.1 / 2.3.2 Flashes | ≤ **3 flashes per second** |
| 2.4.13 Focus Appearance | Area ≥ **2 CSS px** perimeter; **3:1** focused vs unfocused |
| 2.5.5 Target Size (Enhanced) | ≥ **44×44 CSS px** |
| 2.5.8 Target Size (Min) | ≥ **24×24 CSS px** (or 24px-diameter spacing circle) |

---

## 7. Summary — What a Scanner Can Do

Automated tools can only catch part of WCAG issues. GOV.UK recommends combining **automated tools with manual testing**.

| Category | Rules |
|---|---|
| **Auto / Auto (mostly)**: reliable code checks | 1.4.3, 1.4.6, 2.5.3, 2.5.5, 2.5.8, 3.1.1, (4.1.1 best-practice) |
| **Partial**: program flags, human confirms | 1.1.1, 1.2.2, 1.3.1–1.3.6, 1.4.1, 1.4.2, 1.4.4, 1.4.5, 1.4.8–1.4.12, 2.1.1, 2.1.4, 2.2.1, 2.2.2, 2.3.3, 2.4.1–2.4.4, 2.4.6–2.4.13, 2.5.2, 2.5.4, 2.5.7, 3.1.2, 3.1.4, 3.1.5, 3.2.1–3.2.6, 3.3.2, 3.3.8, 3.3.9, 4.1.2, 4.1.3 |
| **Manual**: needs a human | 1.2.1, 1.2.3–1.2.9, 1.4.7, 1.4.13, 2.1.2, 2.1.3, 2.2.3–2.2.6, 2.3.1, 2.3.2, 2.4.5, 2.5.1, 2.5.6, 3.1.3, 3.1.6, 3.3.1, 3.3.3–3.3.7 |

**Suggested first version of the scanner (AA target):** start with the high-value automatable checks:
missing `alt` (1.1.1), form labels (1.3.1/3.3.2/4.1.2), colour contrast (1.4.3), viewport zoom blocking (1.4.4),
page `<title>` (2.4.2), empty/generic links (2.4.4), removed focus outline (2.4.7), target size (2.5.8),
label-in-name (2.5.3), `<html lang>` (3.1.1), `autocomplete` on personal fields (1.3.5), heading structure (1.3.1),
ARIA validity and accessible names (4.1.2), paste-blocking on login (3.3.8).

---

### Further reading (linked from the sources)
- W3C WCAG 2.2 Quick Reference (How to Meet): https://www.w3.org/WAI/WCAG22/quickref/
- W3C Understanding WCAG 2.2: https://www.w3.org/WAI/WCAG22/Understanding/
- WebAIM full WCAG 2 checklist: https://webaim.org/standards/wcag/checklist
- GDS — how to test each criterion: https://github.com/alphagov/wcag-primer/wiki
- GOV.UK — Testing for accessibility: https://www.gov.uk/service-manual/technology/testing-for-accessibility
