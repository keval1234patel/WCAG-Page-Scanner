# WCAG Page Scanner

Enter a page URL and get a list of accessibility problems, checked against WCAG 2.2 (level AA).

| Folder / file | What it is |
|---|---|
| `WCAG22-Rules.md` / `.json` | All WCAG 2.2 rules in plain language (the scanner reads the JSON for rule names and levels) |
| `scanner-api/` | Node + Express server. Opens the page in headless Chrome (Puppeteer) and runs the checks |
| `scanner-ui/` | Angular app (standalone components, Bootstrap) where you enter a URL and read the report |

## Run it

```bash
# 1. API (port 3000) — uses your installed Chrome or Edge
cd scanner-api
npm install
npm start

# 2. UI (port 4200), in a second terminal
cd scanner-ui
npm install
npx ng serve
```

Open http://localhost:4200 and click **Test page with problems** to try it.

After a scan, click **Download PDF** to save the report as a PDF (A4, with page numbers).
The API makes it with the same headless Chrome (`POST /api/report/pdf`, body = the scan report).

Scan from the terminal without the UI:

```bash
cd scanner-api
npm run scan -- https://www.gov.uk
npm run scan -- https://www.gov.uk --json
npm run scan -- https://myapp.com/account --session myapp   # logged in, see below
```

A page gets 30 seconds to load. If its content is ready by then but adverts or trackers are still loading,
the scan continues and the report has a note about it. If the content itself is not ready, the scan stops with an error.

## Pages that need a login (saved sessions)

Log in once by hand, then scan logged-in pages as often as you like.

```bash
cd scanner-api

# 1. A Chrome window opens on the login page. Log in there (password, MFA, SSO:
#    anything works), then press Enter in the terminal to save the session.
npm run login -- https://myapp.com/login --name myapp

# 2. Scan pages behind the login
npm run scan -- https://myapp.com/account --session myapp

# List saved sessions
npm run login -- --list
```

In the UI, pick the session in the **Log in with** list (it appears once a session is saved).

- The login window is a fresh, empty browser, not your everyday Chrome. Your password is never saved:
  only the cookies, localStorage and sessionStorage the website stores after you log in, in `scanner-api/sessions/<name>.json`.
- **Keep session files private.** Anyone who has one is logged in until the website ends the session.
  The folder is in `.gitignore`, and the API only sends session names and dates to the UI, never cookie values.
- Each logged-in scan runs in its own private browser context, so a session never leaks into public scans.
- If the page redirects to the login page, the scan stops with *"Session … has expired"*. Run `npm run login` again.
- `inspect.js` and `fix-report.js` (used by the agents) open the page again with the same session the scan used.
- Use a test account on a test environment where you can. The scanner only opens the URL you give it. It does not click anything.
- To try it: `npm run login -- http://localhost:3000/test-pages/login.html --name demo` (any username and password work),
  then scan `http://localhost:3000/test-pages/account.html` with `--session demo`. It finds the planted image without alt
  and empty link, plus small link targets (2.5.8) in its menu: 8 errors.

## Scanning a whole site (crawler)

Start at one page, and the crawler scans it, follows its links to other pages of the same site, scans those, and so on.
Combine it with a saved session to scan every page behind a login.

```bash
cd scanner-api
npm run crawl -- https://myapp.com/dashboard --session myapp
npm run crawl -- https://example.com --max-pages 20 --max-depth 2
npm run crawl -- https://myapp.com --session myapp --exclude /admin --exclude reset-password
npm run crawl -- --list          # saved crawls
```

In the UI, tick **Scan the whole site** and press **Scan site**. You see live progress, the rules broken on the most
pages, and a table of pages. **View** opens one page's full report.

| Setting | Default | Limit |
|---|---|---|
| `--max-pages` | 50 | 500 |
| `--max-depth` (clicks away from the start page) | 3 | 10 |
| Pages scanned at the same time | 2 | 4 |

**Safety rules.** A logged-in crawler could otherwise change real data:
- It only follows plain links (`<a href>`), the way a person opens them. It never clicks buttons and never submits forms.
- It stays on the start page's site (same origin). It skips files (PDF, images, zip…), `mailto:` links and the session's login page.
- It skips links whose address contains **logout, log-out, signout, sign-out, logoff, delete, remove, destroy,
  unsubscribe, deactivate or cancel**. Add your own with `--exclude <text>` (for example `/admin`). Pages like
  `/cancellation-policy` are skipped too, so check the excluded examples in the summary.
- All pages of a crawl share one login, so cookies the site renews during the crawl are kept.
  If the login runs out, the crawl stops (*"Session … has expired"*) instead of scanning login pages.
- Even so, use a test account on a test environment. Some apps change data on a plain link (for example `/items/5/archive`).
  Add those words with `--exclude`.

**Results.** Every page is saved as a normal scan with its own scan number, so the agents work on it as usual.
The crawl summary is saved in `scan-results/_crawls/<crawl id>.json`. Press Ctrl+C once to finish the current pages and stop.

To try it: save the demo session (see above), then `npm run crawl -- http://localhost:3000/test-pages/account.html --session demo`.
It should scan 4 pages and skip the "Log out" and "Delete my account" links.

## Menus, dialogs and form steps (user flows)

A normal scan only sees what is visible when the page loads. Menus, dialogs, tabs, error messages and later form steps
stay hidden, so their problems are missed. A **user flow** is a short script: open a page, do what a person would do,
and scan at the moments you choose. It can also check keyboard behaviour, such as "focus moves into the dialog" and
"Escape closes it".

```bash
cd scanner-api
npm run flow -- demo-menu-dialog              # a flow in scanner-api/flows/
npm run flow -- path/to/my-flow.json          # a flow file anywhere
npm run flow -- main-menu --session myapp     # with a saved login
npm run flow -- --list
```

### One report for the page and its menus

```bash
npm run flow -- main-menu --add-to 3          # scan 3 = the normal scan of the same page
```

This makes one new scan with everything: the findings of scan 3 (with the same ids), the problems inside the menus and
popups, and the failed keyboard checks. Use the new scan number with the agents. They and the report repeat the steps of
the flow, so they see the open menu too. Good to know:

- A `goto` to the start page means a fresh start: the steps before it are not repeated.
- Steps are repeated several times, so do not use `--add-to` with a flow that sends forms or changes data.
- Give a scan step and its expect steps the same selector (`scope` and `selector`). Then the report can say where
  the problem is, with the label of the scan step.
- A failed check without a WCAG rule (`ruleId`) is only a note, not a finding.

In the UI, flows are listed in the **User flows** card with a **Run** button. **View** opens each scanned state.

A flow is a JSON file. Copy [flows/demo-menu-dialog.json](scanner-api/flows/demo-menu-dialog.json) to start:

```json
{
  "name": "main-menu",
  "description": "Open the main menu and check it",
  "startUrl": "https://myapp.com/account",
  "session": "myapp",
  "steps": [
    { "action": "scan", "label": "Page, nothing open" },
    { "action": "click", "selector": "#menu-button" },
    { "action": "waitFor", "selector": "#main-menu" },
    { "action": "scan", "label": "Menu open", "scope": "#main-menu" },
    { "action": "press", "key": "Escape" },
    { "action": "expectHidden", "selector": "#main-menu", "message": "Escape closes the menu" }
  ]
}
```

| Action | Needs | What it does |
|---|---|---|
| `scan` | `label`, optional `scope` | Checks the page as it is now. With `scope`, only problems inside that element are listed. |
| `click`, `hover`, `focus` | `selector` | Clicks, hovers over, or gives keyboard focus to an element. |
| `type` | `selector`, `text`, optional `clear` | Types text. Use `"${env:MY_VAR}"` for secrets: the value comes from an environment variable and is never saved. |
| `select` | `selector`, `value` | Chooses an option in a `<select>`. |
| `press` | `key` | Presses a key: `Escape`, `Tab`, `Enter`, `ArrowDown`… |
| `goto` | `url` | Opens another page (may be relative). |
| `waitFor` | `selector`, optional `state` | Waits until it is `visible` (default), `hidden` or `attached`. |
| `wait` | `ms` | Waits up to 30000 ms. |
| `expectFocusIn` | `selector` | Checks that keyboard focus is inside the element (WCAG 2.4.3 unless `ruleId` says otherwise). |
| `expectVisible`, `expectHidden` | `selector` | Checks that the element is shown, or hidden. |

Any step can have `timeoutMs` (default 10000, max 60000). Expect steps can have `ruleId` and `message`.

- **A failed expect step** is a finding (for example "Focus should move into the dialog"), and the flow continues.
- **A step that cannot be done** (element not found) stops the flow. A picture of the page at that moment is saved,
  and the error names the selector.
- **Every scan step is saved as a normal scan** with its own number, plus the flow name, step and scope, so the agents
  work on it as usual. The flow result is saved in `scan-results/_flows/<flow run id>.json`.
- **Flows do exactly what their steps say,** including clicking buttons that change data. Run them on a test account.
- **The API only runs flows from the `flows/` folder,** by name. It never runs steps sent by the browser.

The demo flow runs on [test-pages/menu-dialog.html](scanner-api/test-pages/menu-dialog.html). The page is clean when it loads,
but its menu has an empty link, and its "newsletter" dialog has an unlabelled field, an unnamed close button,
does not move focus inside, and does not close with Escape. The "settings" dialog does everything correctly.

## Saved results

Every scan is saved with its own **scan number**, in a folder per application and per page:

```
scan-results/
  www.bbc.com/            the application (site name)
    home/                 the page
      scan-102/           one scan
        scan.json         the scan result
        pictures/         pictures of the findings
        review.md         verdicts from false-alarm-checker
        fixes.json        fixes from fix-advisor
        fix-report.html   report with before and after pictures
        fix-report.pdf    the same report as a PDF (both end with the entire page before and after)
        manager-report.pdf  only the one-page summary for managers
        no-problems-report.pdf  instead of the reports above, when there is nothing to fix
  _index/                 finds the folder of a scan number (do not edit)
  _crawls/                whole-site scans: one summary file per crawl
  _flows/                 user flow results (and a picture when a step failed)
```

List all saved scans: `node src/inspect.js list` (in `scanner-api`).

If Chrome is in an unusual place, set `CHROME_PATH` to its `.exe`.

## Agents (Claude Code)

Ask for them by name, with a scan number or a URL, in a Claude Code chat opened in this folder.
For example: *Use the false-alarm-checker agent on scan 102*.

| Agent | What it does | Uses |
|---|---|---|
| `false-alarm-checker` | Decides which scan findings are real | `scanner-api/src/inspect.js` |
| `fix-advisor` | Tests fixes for real findings and writes the client report, `fix-report.html` and `fix-report.pdf`, with pictures, and `manager-report.pdf`, a one-page summary for managers. Without confirmed problems: `no-problems-report.pdf` | `scanner-api/src/fix-report.js` |

### Levels in the client report

The report counts the confirmed problems and gives each a level, with fixed rules (`getSeverity` in `scanner-api/src/report-page.js`):

| Level | Colour | Examples |
|---|---|---|
| Major | Red | A button or link without a name, an image without alt text, text contrast under 3:1 |
| Medium | Yellow | Text contrast from 3:1, targets that are too small |
| Minor | White | Contrast that almost passes (85% of the needed value), heading order, missing autocomplete |

The levels are our own advice on what to fix first. WCAG has no such levels.

## What version 1 checks

| Rule | Check |
|---|---|
| 1.1.1 | Images without alt, file-name or generic alt, unnamed image buttons / `role="img"` |
| 1.3.1 / 3.3.2 / 4.1.2 | Form fields without a label; fields labelled only by a placeholder |
| 1.3.1 | No `<h1>`, skipped heading levels, empty headings (a page with no headings at all only gets a note) |
| 1.3.5 | Personal-data fields without `autocomplete`, or with an invalid value |
| 1.4.3 | Text colour contrast (4.5:1, or 3:1 for large text) |
| 1.4.4 | Viewport blocks zoom (`user-scalable=no`, `maximum-scale` < 2) |
| 2.4.2 | Missing or generic page `<title>` |
| 2.4.4 | Empty links and "click here"-style links |
| 2.4.7 | No visible change when an element gets keyboard focus (text boxes with a blinking cursor pass) |
| 2.5.3 | Visible label not included in the accessible name |
| 2.5.8 | Targets under 24×24px that are too close to other targets |
| 3.1.1 | Missing or invalid `<html lang>` |
| 3.3.8 | Paste blocked on login fields |
| 4.1.2 | Invalid roles / aria-* attributes, broken aria references, aria-hidden on focusable elements, unnamed buttons, custom widgets without state |

Each check lists at most 500 errors and 500 items to review. If a page has more, a note in the report says how many were left out.

**Errors** are definite failures. **To review** items need a person to confirm them.
An automated scan finds only part of WCAG problems. Manual testing is still needed.

## Testing the checks

`scanner-api/test-pages/bad-page.html` has one planted problem per check (it should report 22 errors and 8 to review).
`scanner-api/test-pages/good-page.html` does the same things correctly (it should report nothing).
