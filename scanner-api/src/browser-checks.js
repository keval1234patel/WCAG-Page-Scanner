// =====================================================================
// browser-checks.js
// ---------------------------------------------------------------------
// This file is NOT run by Node. The scanner reads it as text and runs it
// INSIDE the web page that is being scanned (in headless Chrome).
// Running inside the page lets us use the real, rendered page: computed
// colours, element sizes, focus styles and so on.
//
// The whole file is one big function that runs straight away and
// returns a list of "findings" (problems found on the page).
//
// Each finding looks like this:
//   {
//     ruleId:         "1.1.1",          // main WCAG rule that is broken
//     relatedRuleIds: ["4.1.2"],        // other rules the same problem touches
//     type:           "error",          // "error" = definite failure,
//                                       // "warning" = a human must confirm
//     message:        "Image has no alt attribute",
//     selector:       "main > img:nth-of-type(2)", // where it is on the page
//     snippet:        "<img src=...>"   // short piece of the HTML
//   }
// =====================================================================
(function runWcagChecks() {
  'use strict';

  // -------------------------------------------------------------------
  // Settings (named constants instead of "magic numbers")
  // -------------------------------------------------------------------

  // Most errors, and most warnings, listed per check, so a huge page cannot
  // produce thousands of near-identical results. They are counted separately:
  // many "to review" items must never push out real errors.
  const MAX_FINDINGS_PER_TYPE = 500;

  // Longest HTML snippet we send back for one element (characters).
  const MAX_SNIPPET_LENGTH = 250;

  // WCAG 1.4.3: normal text needs at least 4.5:1 contrast.
  const CONTRAST_NORMAL_TEXT = 4.5;

  // WCAG 1.4.3: large text only needs 3:1 contrast.
  const CONTRAST_LARGE_TEXT = 3;

  // "Large text" = at least 24px regular ...
  const LARGE_TEXT_PX = 24;

  // ... or at least 18.66px (14pt) when bold.
  const LARGE_BOLD_TEXT_PX = 18.66;

  // Font weight at which text counts as "bold".
  const BOLD_FONT_WEIGHT = 700;

  // WCAG 2.5.8: targets should be at least 24 x 24 CSS pixels.
  const MIN_TARGET_SIZE_PX = 24;

  // WCAG 1.4.4: users must be able to zoom to at least 200% (scale 2).
  const MIN_ALLOWED_MAX_SCALE = 2;

  // How many focusable elements we test for a visible focus style.
  // Each test changes focus, so we keep it bounded on huge pages.
  const MAX_FOCUS_ELEMENTS = 200;

  // How many elements inside each focusable element we also look at.
  // The focus style is often on an inner icon, not on the button itself.
  const MAX_INNER_FOCUS_ELEMENTS = 30;

  // Input types without a blinking text cursor. In all other inputs the
  // cursor itself shows where the keyboard focus is.
  const INPUT_TYPES_WITHOUT_CURSOR = new Set([
    'button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'image',
    'month', 'radio', 'range', 'reset', 'submit', 'time', 'week'
  ]);

  // How many targets we compare with each other for the target size
  // spacing exception (this comparison grows quickly with page size).
  const MAX_TARGETS_FOR_SPACING = 600;

  // -------------------------------------------------------------------
  // Reference lists used by the checks
  // -------------------------------------------------------------------

  // Link texts that say nothing about where the link goes (2.4.4).
  const GENERIC_LINK_TEXTS = [
    'click here', 'click', 'here', 'more', 'read more', 'learn more',
    'link', 'this link', 'go', 'details', 'more info', 'info', 'continue'
  ];

  // Alt texts that do not describe the image (1.1.1).
  const GENERIC_ALT_TEXTS = [
    'image', 'img', 'photo', 'picture', 'graphic', 'icon', 'spacer', 'logo image'
  ];

  // Page titles that do not describe the page (2.4.2).
  const GENERIC_PAGE_TITLES = ['untitled', 'document', 'home', 'page', 'new page', 'index'];

  // Alt text that is really a file name, e.g. "IMG_1234.jpg" (1.1.1).
  const FILE_NAME_PATTERN = /\.(png|jpe?g|gif|svg|webp|bmp|avif|tiff?)$/i;

  // Valid "lang" values look like "en", "en-GB", "zh-Hant-TW" (3.1.1).
  const LANG_CODE_PATTERN = /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i;

  // Every valid ARIA role (ARIA 1.2). "doc-*" and "graphics-*" roles
  // from the extra ARIA modules are allowed separately below.
  const VALID_ARIA_ROLES = new Set([
    'alert', 'alertdialog', 'application', 'article', 'banner', 'blockquote',
    'button', 'caption', 'cell', 'checkbox', 'code', 'columnheader', 'combobox',
    'comment', 'complementary', 'contentinfo', 'definition', 'deletion', 'dialog',
    'directory', 'document', 'emphasis', 'feed', 'figure', 'form', 'generic',
    'grid', 'gridcell', 'group', 'heading', 'img', 'image', 'insertion', 'link',
    'list', 'listbox', 'listitem', 'log', 'main', 'mark', 'marquee', 'math',
    'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'meter',
    'navigation', 'none', 'note', 'option', 'paragraph', 'presentation',
    'progressbar', 'radio', 'radiogroup', 'region', 'row', 'rowgroup',
    'rowheader', 'scrollbar', 'search', 'searchbox', 'separator', 'slider',
    'spinbutton', 'status', 'strong', 'subscript', 'suggestion', 'superscript',
    'switch', 'tab', 'table', 'tablist', 'tabpanel', 'term', 'textbox', 'time',
    'timer', 'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem'
  ]);

  // Every valid aria-* attribute name (ARIA 1.2 + 1.3 additions).
  const VALID_ARIA_ATTRIBUTES = new Set([
    'aria-activedescendant', 'aria-atomic', 'aria-autocomplete', 'aria-braillelabel',
    'aria-brailleroledescription', 'aria-busy', 'aria-checked', 'aria-colcount',
    'aria-colindex', 'aria-colindextext', 'aria-colspan', 'aria-controls',
    'aria-current', 'aria-describedby', 'aria-description', 'aria-details',
    'aria-disabled', 'aria-dropeffect', 'aria-errormessage', 'aria-expanded',
    'aria-flowto', 'aria-grabbed', 'aria-haspopup', 'aria-hidden', 'aria-invalid',
    'aria-keyshortcuts', 'aria-label', 'aria-labelledby', 'aria-level', 'aria-live',
    'aria-modal', 'aria-multiline', 'aria-multiselectable', 'aria-orientation',
    'aria-owns', 'aria-placeholder', 'aria-posinset', 'aria-pressed', 'aria-readonly',
    'aria-relevant', 'aria-required', 'aria-roledescription', 'aria-rowcount',
    'aria-rowindex', 'aria-rowindextext', 'aria-rowspan', 'aria-selected',
    'aria-setsize', 'aria-sort', 'aria-valuemax', 'aria-valuemin', 'aria-valuenow',
    'aria-valuetext'
  ]);

  // Roles that a custom (non-native) element must pair with a state
  // attribute, otherwise screen readers cannot announce it (4.1.2).
  const REQUIRED_ARIA_STATE_BY_ROLE = {
    checkbox: 'aria-checked',
    radio: 'aria-checked',
    switch: 'aria-checked',
    slider: 'aria-valuenow',
    scrollbar: 'aria-valuenow'
  };

  // Roles that make an element a control which needs a name (4.1.2).
  const ROLES_THAT_NEED_A_NAME = new Set([
    'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem',
    'menuitemcheckbox', 'menuitemradio', 'option', 'slider', 'spinbutton',
    'textbox', 'searchbox', 'combobox', 'listbox', 'treeitem'
  ]);

  // Valid field names for the autocomplete attribute (1.3.5).
  const VALID_AUTOCOMPLETE_FIELDS = new Set([
    'name', 'honorific-prefix', 'given-name', 'additional-name', 'family-name',
    'honorific-suffix', 'nickname', 'username', 'new-password', 'current-password',
    'one-time-code', 'organization-title', 'organization', 'street-address',
    'address-line1', 'address-line2', 'address-line3', 'address-level1',
    'address-level2', 'address-level3', 'address-level4', 'country',
    'country-name', 'postal-code', 'cc-name', 'cc-given-name',
    'cc-additional-name', 'cc-family-name', 'cc-number', 'cc-exp',
    'cc-exp-month', 'cc-exp-year', 'cc-csc', 'cc-type', 'transaction-currency',
    'transaction-amount', 'language', 'bday', 'bday-day', 'bday-month',
    'bday-year', 'sex', 'url', 'photo', 'tel', 'tel-country-code',
    'tel-national', 'tel-area-code', 'tel-local', 'tel-local-prefix',
    'tel-local-suffix', 'tel-extension', 'email', 'impp', 'webauthn'
  ]);

  // Words that may come before the field name in autocomplete,
  // e.g. "shipping postal-code" or "work email".
  const AUTOCOMPLETE_PREFIX_WORDS = new Set([
    'shipping', 'billing', 'home', 'work', 'mobile', 'fax', 'pager'
  ]);

  // If a field's name/id/label contains one of these words, it probably
  // asks for the user's own personal data, so it should have autocomplete.
  // Each entry: [pattern to look for, autocomplete value we suggest].
  const PERSONAL_FIELD_HINTS = [
    [/e-?mail/i, 'email'],
    [/(phone|mobile|tel\b|telephone)/i, 'tel'],
    [/(first.?name|given.?name|forename|fname)/i, 'given-name'],
    [/(last.?name|family.?name|surname|lname)/i, 'family-name'],
    [/(full.?name|your.?name|^name$)/i, 'name'],
    [/(user.?name|login|user.?id)/i, 'username'],
    [/(post.?code|postal|zip)/i, 'postal-code'],
    [/(street|address)/i, 'street-address'],
    [/(city|town)/i, 'address-level2'],
    [/country/i, 'country-name'],
    [/(birth|bday|dob)/i, 'bday'],
    [/(company|organi[sz]ation)/i, 'organization']
  ];

  // Input types that are never typed into, so they need no label or
  // autocomplete checks.
  const NON_TEXT_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image']);

  // CSS selector for everything a user can click, tap or type into.
  const INTERACTIVE_SELECTOR = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea',
    'summary', '[role="button"]', '[role="link"]', '[role="checkbox"]',
    '[role="radio"]', '[role="switch"]', '[role="tab"]', '[role="menuitem"]',
    '[role="option"]', '[role="slider"]'
  ].join(',');

  // CSS selector for everything that can receive keyboard focus.
  const FOCUSABLE_SELECTOR = [
    'a[href]', 'button:not([disabled])', 'input:not([type="hidden"]):not([disabled])',
    'select:not([disabled])', 'textarea:not([disabled])', 'summary',
    '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]'
  ].join(',');

  // -------------------------------------------------------------------
  // Results storage
  // -------------------------------------------------------------------

  // All findings from all checks end up in this list.
  const findings = [];

  // Notes about checks that could not run fully (shown in the report).
  const checkNotes = [];

  // ===================================================================
  // Helper functions
  // ===================================================================

  // Builds a CSS selector that points to one element, so the user can
  // find it in DevTools. Uses the id when it is unique, otherwise walks
  // up the tree using tag names and :nth-of-type positions.
  function buildSelector(element) {
    // <html>, <head> and <body> exist only once, so their tag name is enough.
    if (['HTML', 'HEAD', 'BODY'].includes(element.tagName)) return element.tagName.toLowerCase();

    // An element with a unique id can be found by its id alone.
    if (element.id && document.querySelectorAll('#' + CSS.escape(element.id)).length === 1) {
      return '#' + CSS.escape(element.id);
    }

    // Otherwise collect one step per ancestor, from the element upwards.
    const steps = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.documentElement) {
      // Stop early when an ancestor has a unique id (shorter selector).
      if (current !== element && current.id &&
          document.querySelectorAll('#' + CSS.escape(current.id)).length === 1) {
        steps.unshift('#' + CSS.escape(current.id));
        break;
      }

      // <body>/<head> are unique: write them without a position number.
      if (current.tagName === 'BODY' || current.tagName === 'HEAD') {
        steps.unshift(current.tagName.toLowerCase());
        break;
      }

      // Work out this element's position among siblings with the same tag.
      const tagName = current.tagName.toLowerCase();
      let position = 1;
      let sibling = current.previousElementSibling;
      while (sibling) {
        if (sibling.tagName === current.tagName) position++;
        sibling = sibling.previousElementSibling;
      }
      steps.unshift(tagName + ':nth-of-type(' + position + ')');
      current = current.parentElement;
    }
    return steps.join(' > ');
  }

  // Returns a short piece of an element's HTML for the report.
  function buildSnippet(element) {
    const html = element.outerHTML || '';
    return html.length > MAX_SNIPPET_LENGTH ? html.slice(0, MAX_SNIPPET_LENGTH) + '…' : html;
  }

  // Turns any text into lower-case words separated by single spaces,
  // so texts can be compared without caring about spacing or case.
  function normaliseText(text) {
    return (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // How many findings the running check left out because of the limit.
  // Reset before each check (see "Run every check" at the end of this file).
  let leftOut = { error: 0, warning: 0 };

  // Saves one finding, unless this check has already hit its limit for that
  // type. Findings over the limit are still counted, so the report can say so.
  // "counter" is an object owned by each check: { error: number, warning: number }.
  function addFinding(counter, finding) {
    if (counter[finding.type] >= MAX_FINDINGS_PER_TYPE) {
      leftOut[finding.type]++;
      return;
    }
    counter[finding.type]++;
    findings.push({
      ruleId: finding.ruleId,
      relatedRuleIds: finding.relatedRuleIds || [],
      type: finding.type,
      message: finding.message,
      selector: finding.element ? buildSelector(finding.element) : null,
      snippet: finding.element ? buildSnippet(finding.element) : null
    });
  }

  // True when the element (or an ancestor) is hidden from everyone:
  // display:none, visibility:hidden, or has no size on screen.
  function isHiddenFromView(element) {
    // checkVisibility() is a built-in Chrome method that checks
    // display, visibility and content-visibility for us.
    if (typeof element.checkVisibility === 'function' &&
        !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      return true;
    }
    const box = element.getBoundingClientRect();
    return box.width === 0 && box.height === 0; // takes up no space at all
  }

  // True when screen readers cannot reach the element because it (or an
  // ancestor) has aria-hidden="true", display:none or visibility:hidden.
  // Note: unlike isHiddenFromView, an element with no size or opacity 0
  // still counts as reachable — screen readers still announce it (e.g. an
  // empty icon link is 0×0 px but is still read out as "link").
  function isHiddenFromScreenReaders(element) {
    if (element.closest('[aria-hidden="true"]')) return true;
    if (typeof element.checkVisibility === 'function') {
      return !element.checkVisibility({ checkVisibilityCSS: true });
    }
    return false;
  }

  // True when a piece of text is really painted where people can see it.
  // Many sites keep text for screen readers only, using tricks such as:
  //   - a 1×1px box with clip / clip-path ("visually hidden" classes),
  //   - text-indent: -9999px or position: left -9999px (moved off-screen),
  //   - a parent with overflow: hidden that cuts the text off.
  // Such text is not seen, so it must not count for contrast or for
  // "visible label" checks.
  function isTextPainted(textNode) {
    const range = document.createRange();
    range.selectNodeContents(textNode);
    const textBox = range.getBoundingClientRect();

    // Too small to see (the 1×1px "visually hidden" trick).
    if (textBox.width <= 1 || textBox.height <= 1) return false;

    // Moved completely off the left or top edge of the page.
    if (textBox.right + window.scrollX <= 0 || textBox.bottom + window.scrollY <= 0) return false;

    // Walk up through the ancestors looking for anything that clips it.
    let ancestor = textNode.parentElement;
    while (ancestor && ancestor !== document.documentElement) {
      const style = getComputedStyle(ancestor);

      // clip: rect(0 0 0 0) or clip-path: inset(50%) hides everything inside.
      if (style.clip && style.clip !== 'auto' && /rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)/.test(style.clip)) return false;
      if (style.clipPath && /inset\(\s*50%/.test(style.clipPath)) return false;

      // overflow: hidden cuts off whatever sticks out of the box.
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const clipBox = ancestor.getBoundingClientRect();
        const overlapWidth = Math.min(textBox.right, clipBox.right) - Math.max(textBox.left, clipBox.left);
        const overlapHeight = Math.min(textBox.bottom, clipBox.bottom) - Math.max(textBox.top, clipBox.top);
        if (overlapWidth <= 1 || overlapHeight <= 1) return false; // text lies outside the box
      }
      ancestor = ancestor.parentElement;
    }
    return true;
  }

  // Returns only the text of an element that people can actually see
  // (skips screen-reader-only text). Used by the "label in name" check.
  function getVisibleText(element) {
    let text = '';
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (textNode.textContent.trim() && isTextPainted(textNode)) text += ' ' + textNode.textContent;
    }
    return normaliseText(text);
  }

  // Collects the text that a screen reader would read out for the inside
  // of an element: visible text, image alt texts and aria-labels of
  // child elements. Hidden children are skipped.
  function getTextFromSubtree(node) {
    // Plain text: use it as it is.
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;

    // Ignore comments and other non-element nodes.
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const element = node;

    // Hidden children are not read out.
    if (element.getAttribute('aria-hidden') === 'true') return '';
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return '';

    // A child with its own aria-label is read by that label.
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return ' ' + ariaLabel + ' ';

    // Images inside a link/button are read by their alt text.
    if (element.tagName === 'IMG' || element.tagName === 'AREA') {
      return ' ' + (element.getAttribute('alt') || '') + ' ';
    }

    // Inline SVG icons may carry a <title> that acts as their name.
    if (element.tagName.toLowerCase() === 'svg') {
      const svgTitle = element.querySelector('title');
      return svgTitle ? ' ' + svgTitle.textContent + ' ' : '';
    }

    // Buttons made from <input> show their value as text.
    if (element.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(element.type)) {
      return ' ' + (element.value || '') + ' ';
    }

    // Otherwise join the text of all children.
    let text = '';
    for (const child of element.childNodes) text += getTextFromSubtree(child);

    // Block elements (div, p, li…) break words apart, so add spaces.
    return style.display === 'inline' ? text : ' ' + text + ' ';
  }

  // Joins the text of all elements whose ids are listed in an
  // aria-labelledby / aria-describedby value.
  function getTextFromIdList(idList) {
    return idList.split(/\s+/)
      .map(id => document.getElementById(id))
      .filter(Boolean)
      .map(referenced => getTextFromSubtree(referenced))
      .join(' ');
  }

  // Works out the "accessible name" of an element: the text a screen
  // reader announces for it. This is a simplified version of the official
  // W3C algorithm, covering the cases that matter for these checks.
  // Returns { name, source } where source says where the name came from.
  function getAccessibleName(element) {
    // 1. aria-labelledby wins over everything else.
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = normaliseText(getTextFromIdList(labelledBy));
      if (text) return { name: text, source: 'aria-labelledby' };
    }

    // 2. Next comes aria-label.
    const ariaLabel = normaliseText(element.getAttribute('aria-label'));
    if (ariaLabel) return { name: ariaLabel, source: 'aria-label' };

    const tagName = element.tagName.toLowerCase();

    // 3. Images and image buttons use their alt text.
    if (tagName === 'img' || tagName === 'area' ||
        (tagName === 'input' && element.type === 'image')) {
      const alt = normaliseText(element.getAttribute('alt'));
      if (alt) return { name: alt, source: 'alt' };
    }

    // 4. Form fields use a <label> linked by "for", or a wrapping <label>.
    const isFormField = ['input', 'select', 'textarea'].includes(tagName);
    if (isFormField) {
      if (element.labels && element.labels.length > 0) {
        const labelText = normaliseText(
          Array.from(element.labels).map(label => getTextFromSubtree(label)).join(' ')
        );
        if (labelText) return { name: labelText, source: 'label' };
      }
    }

    // 5. Buttons and links (and similar roles) use their inner text.
    const role = element.getAttribute('role');
    const namedByContent = ['a', 'button', 'summary'].includes(tagName) ||
      ['button', 'link', 'tab', 'menuitem', 'option', 'heading', 'checkbox', 'radio', 'switch', 'treeitem']
        .includes(role) || /^h[1-6]$/.test(tagName);
    if (namedByContent) {
      const text = normaliseText(getTextFromSubtree(element));
      if (text) return { name: text, source: 'content' };
    }

    // 6. Buttons made from <input> use their value (or a browser default).
    if (tagName === 'input' && ['submit', 'reset', 'button'].includes(element.type)) {
      const value = normaliseText(element.value);
      if (value) return { name: value, source: 'value' };
      if (element.type !== 'button') return { name: element.type, source: 'browser-default' };
    }

    // 7. Inline SVG uses its <title> child.
    if (tagName === 'svg') {
      const svgTitle = element.querySelector('title');
      if (svgTitle && normaliseText(svgTitle.textContent)) {
        return { name: normaliseText(svgTitle.textContent), source: 'svg-title' };
      }
    }

    // 8. Last resorts: the title attribute, then the placeholder.
    const title = normaliseText(element.getAttribute('title'));
    if (title) return { name: title, source: 'title' };
    const placeholder = normaliseText(element.getAttribute('placeholder'));
    if (placeholder) return { name: placeholder, source: 'placeholder' };

    // No name found at all.
    return { name: '', source: 'none' };
  }

  // ---- Colour helpers (used by the contrast check) -------------------

  // A tiny off-screen canvas, used to convert any CSS colour format
  // (oklch, hsl, color(...)…) into plain red/green/blue numbers.
  const colourCanvasContext = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

  // Turns a CSS colour string into { r, g, b, a } (0-255, alpha 0-1).
  // Returns null when the colour cannot be understood.
  function parseColour(cssColour) {
    // Fast path: Chrome usually returns "rgb(r, g, b)" or "rgba(r, g, b, a)".
    const match = cssColour.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/);
    if (match) {
      let alpha = match[4] === undefined ? 1 : parseFloat(match[4]);
      if (match[4] && match[4].endsWith('%')) alpha = alpha / 100; // "50%" → 0.5
      return { r: +match[1], g: +match[2], b: +match[3], a: alpha };
    }

    // Slow path: let the canvas paint one pixel and read it back.
    try {
      colourCanvasContext.clearRect(0, 0, 1, 1);
      colourCanvasContext.fillStyle = '#000';     // reset to a known value
      colourCanvasContext.fillStyle = cssColour;  // ignored if invalid
      colourCanvasContext.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = colourCanvasContext.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    } catch (error) {
      // Reading the canvas can fail in unusual pages; skip this colour.
      return null;
    }
  }

  // Paints colour "top" (which may be see-through) over solid colour
  // "bottom" and returns the solid colour you would actually see.
  function blendColours(top, bottom) {
    const alpha = top.a;
    return {
      r: top.r * alpha + bottom.r * (1 - alpha),
      g: top.g * alpha + bottom.g * (1 - alpha),
      b: top.b * alpha + bottom.b * (1 - alpha),
      a: 1
    };
  }

  // Relative luminance: how bright a colour looks to the human eye,
  // from 0 (black) to 1 (white). Formula from the WCAG definition.
  function relativeLuminance(colour) {
    // Convert each 0-255 channel into the "linear" value WCAG uses.
    const toLinear = channel => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLinear(colour.r) + 0.7152 * toLinear(colour.g) + 0.0722 * toLinear(colour.b);
  }

  // Contrast ratio between two solid colours, from 1 (same) to 21 (black/white).
  function contrastRatio(colourA, colourB) {
    const lighter = Math.max(relativeLuminance(colourA), relativeLuminance(colourB));
    const darker = Math.min(relativeLuminance(colourA), relativeLuminance(colourB));
    return (lighter + 0.05) / (darker + 0.05);
  }

  // Finds the solid background colour behind an element by walking up
  // through its ancestors and stacking their background colours.
  // Returns { colour } or { unknown: reason } when a background image,
  // gradient or video makes the real colour impossible to know.
  function findBackgroundColour(element) {
    const layers = [];        // see-through colours found on the way up
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE) {
      const style = getComputedStyle(current);

      // Images and gradients behind text: we cannot know the colour.
      if (style.backgroundImage && style.backgroundImage !== 'none') {
        return { unknown: 'text is over a background image or gradient' };
      }
      if (['IMG', 'VIDEO', 'CANVAS'].includes(current.tagName)) {
        return { unknown: 'text is over media' };
      }

      const colour = parseColour(style.backgroundColor);
      if (colour && colour.a > 0) {
        layers.push(colour);
        if (colour.a >= 1) break; // a solid colour hides everything behind it
      }
      current = current.parentElement;
    }

    // Start from white (the browser's default page colour) and paint
    // each layer on top, from the furthest ancestor to the closest.
    let result = { r: 255, g: 255, b: 255, a: 1 };
    for (let index = layers.length - 1; index >= 0; index--) {
      result = blendColours(layers[index], result);
    }
    return { colour: result };
  }

  // Formats a colour as a "#rrggbb" string for messages.
  function colourToHex(colour) {
    const toHex = value => Math.round(value).toString(16).padStart(2, '0');
    return '#' + toHex(colour.r) + toHex(colour.g) + toHex(colour.b);
  }

  // ===================================================================
  // The checks — one function per check
  // ===================================================================

  // -------------------------------------------------------------------
  // Check 1 — 1.1.1 Non-text Content: images need text alternatives.
  // -------------------------------------------------------------------
  function checkImageAlternatives() {
    const counter = { error: 0, warning: 0 };

    // <img> elements.
    for (const image of document.querySelectorAll('img')) {
      if (isHiddenFromScreenReaders(image)) continue;             // not read out anyway
      const role = image.getAttribute('role');
      if (role === 'presentation' || role === 'none') continue;   // marked decorative

      const altAttribute = image.getAttribute('alt');
      const hasAriaName = image.hasAttribute('aria-label') || image.hasAttribute('aria-labelledby');

      if (altAttribute === null && !hasAriaName) {
        // No alt at all: screen readers read the file name instead.
        addFinding(counter, {
          ruleId: '1.1.1', type: 'error', element: image,
          message: 'Image has no alt attribute. Add alt text, or alt="" if it is decorative.'
        });
        continue;
      }

      // alt is present: check that it is not obviously useless.
      const altText = normaliseText(altAttribute);
      if (altText && FILE_NAME_PATTERN.test(altText)) {
        addFinding(counter, {
          ruleId: '1.1.1', type: 'error', element: image,
          message: 'Alt text is a file name ("' + altText + '"). Describe the image instead.'
        });
      } else if (GENERIC_ALT_TEXTS.includes(altText)) {
        addFinding(counter, {
          ruleId: '1.1.1', type: 'warning', element: image,
          message: 'Alt text "' + altText + '" does not describe the image.'
        });
      }
    }

    // Image buttons: <input type="image"> must say what the button does.
    for (const imageButton of document.querySelectorAll('input[type="image"]')) {
      if (isHiddenFromScreenReaders(imageButton)) continue;
      if (!getAccessibleName(imageButton).name) {
        addFinding(counter, {
          ruleId: '1.1.1', relatedRuleIds: ['4.1.2'], type: 'error', element: imageButton,
          message: 'Image button has no alt text, so its purpose is unknown.'
        });
      }
    }

    // Image map areas that are links need alt text.
    for (const area of document.querySelectorAll('area[href]')) {
      if (!normaliseText(area.getAttribute('alt')) && !area.hasAttribute('aria-label')) {
        addFinding(counter, {
          ruleId: '1.1.1', relatedRuleIds: ['2.4.4'], type: 'error', element: area,
          message: 'Image map area has no alt text.'
        });
      }
    }

    // Elements marked as images with role="img" (often SVG icons).
    for (const roleImage of document.querySelectorAll('[role="img"]')) {
      if (isHiddenFromScreenReaders(roleImage)) continue;
      if (!getAccessibleName(roleImage).name) {
        addFinding(counter, {
          ruleId: '1.1.1', type: 'error', element: roleImage,
          message: 'Element with role="img" has no name. Add aria-label or aria-labelledby.'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 2 — 1.3.1 / 3.3.2 / 4.1.2: form fields need labels.
  // -------------------------------------------------------------------
  function checkFormLabels() {
    const counter = { error: 0, warning: 0 };
    const fields = document.querySelectorAll('input, select, textarea, [role="textbox"], [role="combobox"], [role="searchbox"]');

    for (const field of fields) {
      if (field.tagName === 'INPUT' && NON_TEXT_INPUT_TYPES.has(field.type)) continue; // buttons, hidden
      if (isHiddenFromScreenReaders(field)) continue;

      const { name, source } = getAccessibleName(field);

      if (!name) {
        // Nothing at all tells the user what to enter.
        addFinding(counter, {
          ruleId: '4.1.2', relatedRuleIds: ['1.3.1', '3.3.2'], type: 'error', element: field,
          message: 'Form field has no label. Add a <label for="…">, or aria-label / aria-labelledby.'
        });
      } else if (source === 'placeholder' || source === 'title') {
        // A placeholder disappears while typing; a title only shows on hover.
        addFinding(counter, {
          ruleId: '3.3.2', relatedRuleIds: ['1.3.1'], type: 'warning', element: field,
          message: 'Field is only labelled by its ' + source + ' ("' + name +
            '"). Add a visible <label> that stays on screen.'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 3 — 1.4.3 Contrast (Minimum): text must be readable.
  // -------------------------------------------------------------------
  function checkTextContrast() {
    const counter = { error: 0, warning: 0 };
    const checkedElements = new Set(); // check each element only once

    // Walk through every piece of text on the page.
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (!textNode.textContent.trim()) continue;          // only spaces
      const element = textNode.parentElement;
      if (!element || checkedElements.has(element)) continue;

      // Skip text in tags that are never shown as text.
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION'].includes(element.tagName)) continue;
      if (isHiddenFromView(element)) continue;

      // Skip screen-reader-only text: nobody sees it, so contrast does not apply.
      if (!isTextPainted(textNode)) continue;
      checkedElements.add(element); // measured once per element

      // WCAG exception: disabled controls do not need to meet contrast.
      if (element.closest(':disabled, [aria-disabled="true"]')) continue;

      const style = getComputedStyle(element);
      const textColour = parseColour(style.color);
      if (!textColour || textColour.a === 0) continue;     // invisible text

      const background = findBackgroundColour(element);
      const textSample = normaliseText(textNode.textContent).slice(0, 40);

      if (background.unknown) {
        // We cannot measure this one reliably — ask a human.
        addFinding(counter, {
          ruleId: '1.4.3', type: 'warning', element,
          message: 'Contrast could not be measured (' + background.unknown + '). Check "' +
            textSample + '" by eye.'
        });
        continue;
      }

      // Semi-transparent text is painted over its background first.
      const visibleTextColour = textColour.a < 1 ? blendColours(textColour, background.colour) : textColour;
      const ratio = contrastRatio(visibleTextColour, background.colour);

      // Large text has a lower requirement than normal text.
      const fontSizePx = parseFloat(style.fontSize);
      const isBold = parseInt(style.fontWeight, 10) >= BOLD_FONT_WEIGHT;
      const isLargeText = fontSizePx >= LARGE_TEXT_PX || (isBold && fontSizePx >= LARGE_BOLD_TEXT_PX);
      const requiredRatio = isLargeText ? CONTRAST_LARGE_TEXT : CONTRAST_NORMAL_TEXT;

      if (ratio < requiredRatio) {
        addFinding(counter, {
          ruleId: '1.4.3', type: 'error', element,
          message: 'Low contrast ' + ratio.toFixed(2) + ':1 (needs ' + requiredRatio + ':1) — text ' +
            colourToHex(visibleTextColour) + ' on ' + colourToHex(background.colour) +
            ' for "' + textSample + '".'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 4 — 1.4.4 Resize Text: the page must not block zooming.
  // -------------------------------------------------------------------
  function checkViewportZoom() {
    const counter = { error: 0, warning: 0 };

    for (const viewportTag of document.querySelectorAll('meta[name="viewport" i]')) {
      // Turn "width=device-width, user-scalable=no" into { 'user-scalable': 'no', ... }.
      const settings = {};
      for (const part of (viewportTag.getAttribute('content') || '').split(/[,;]/)) {
        const [key, value] = part.split('=').map(piece => (piece || '').trim().toLowerCase());
        if (key) settings[key] = value;
      }

      // user-scalable=no (or 0) switches pinch-zoom off completely.
      if (settings['user-scalable'] === 'no' || settings['user-scalable'] === '0') {
        addFinding(counter, {
          ruleId: '1.4.4', relatedRuleIds: ['1.4.10'], type: 'error', element: viewportTag,
          message: 'Viewport sets user-scalable=no, which stops people from zooming in.'
        });
      }

      // maximum-scale below 2 stops zooming before 200%.
      const maximumScale = parseFloat(settings['maximum-scale']);
      if (!Number.isNaN(maximumScale) && maximumScale < MIN_ALLOWED_MAX_SCALE) {
        addFinding(counter, {
          ruleId: '1.4.4', relatedRuleIds: ['1.4.10'], type: 'error', element: viewportTag,
          message: 'Viewport sets maximum-scale=' + maximumScale + ', so users cannot zoom to 200%.'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 5 — 2.4.2 Page Titled: the page needs a useful <title>.
  // -------------------------------------------------------------------
  function checkPageTitle() {
    const counter = { error: 0, warning: 0 };
    const title = normaliseText(document.title);
    const titleElement = document.querySelector('title');

    if (!title) {
      addFinding(counter, {
        ruleId: '2.4.2', type: 'error', element: titleElement,
        message: 'Page has no <title>, or the title is empty.'
      });
    } else if (GENERIC_PAGE_TITLES.includes(title)) {
      addFinding(counter, {
        ruleId: '2.4.2', type: 'warning', element: titleElement,
        message: 'Page title "' + document.title.trim() + '" does not describe the page.'
      });
    }
  }

  // -------------------------------------------------------------------
  // Check 6 — 2.4.4 Link Purpose: links need meaningful text.
  // -------------------------------------------------------------------
  function checkLinkText() {
    const counter = { error: 0, warning: 0 };

    for (const link of document.querySelectorAll('a[href], [role="link"]')) {
      if (isHiddenFromScreenReaders(link)) continue;
      const { name } = getAccessibleName(link);

      if (!name) {
        // Screen readers would only say "link" or read the URL.
        addFinding(counter, {
          ruleId: '2.4.4', relatedRuleIds: ['4.1.2'], type: 'error', element: link,
          message: 'Link has no text. If it is an icon or image, give it an aria-label or alt text.'
        });
      } else if (GENERIC_LINK_TEXTS.includes(name.replace(/[.…!:>»→]+$/, '').trim())) {
        // "Read more" is fine only if the surrounding sentence explains it.
        addFinding(counter, {
          ruleId: '2.4.4', type: 'warning', element: link,
          message: 'Link text "' + name + '" does not say where it goes. Check that the ' +
            'surrounding text explains it, or make the link text specific.'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 7 — 2.4.7 Focus Visible: keyboard focus must be visible.
  // We focus each element and compare its look before and after.
  // -------------------------------------------------------------------

  // True when focusing the element shows a blinking text cursor, which
  // counts as a visible sign of focus (W3C names it as a valid way).
  function showsTextCursor(element) {
    const isTextInput = element.tagName === 'INPUT' && !INPUT_TYPES_WITHOUT_CURSOR.has(element.type);
    const isTextBox = isTextInput || element.tagName === 'TEXTAREA';
    if (!isTextBox && !element.isContentEditable) return false;
    if (isTextBox && element.readOnly) return false;      // no cursor when typing is not allowed

    // Some sites hide the cursor with caret-color: transparent.
    const cursorColour = parseColour(getComputedStyle(element).caretColor);
    return !cursorColour || cursorColour.a > 0;
  }

  function checkFocusVisible() {
    const counter = { error: 0, warning: 0 };

    // Turn off animations for a moment: otherwise the "focused" style
    // might still be at the start of a fade-in when we measure it.
    const noAnimationStyle = document.createElement('style');
    noAnimationStyle.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
    document.head.appendChild(noAnimationStyle);

    // CSS properties that usually change to show focus.
    const FOCUS_STYLE_PROPERTIES = [
      'outlineStyle', 'outlineWidth', 'outlineColor', 'boxShadow', 'borderTopColor',
      'borderBottomColor', 'borderTopWidth', 'borderBottomWidth', 'backgroundColor',
      'color', 'textDecorationLine', 'transform'
    ];

    // Takes a "photo" of the focus-related styles of an element,
    // the visible elements inside it (e.g. a ring around a button's icon),
    // their ::before/::after decorations, and the parent
    // (some sites style the parent with :focus-within).
    const takeStyleSnapshot = (element, innerElements) => {
      const parts = [];
      const sources = [];
      for (const part of [element, ...innerElements]) {
        sources.push(getComputedStyle(part), getComputedStyle(part, '::before'), getComputedStyle(part, '::after'));
      }
      if (element.parentElement) sources.push(getComputedStyle(element.parentElement));
      for (const style of sources) {
        for (const property of FOCUS_STYLE_PROPERTIES) parts.push(style[property]);
      }
      return parts.join('|');
    };

    try {
      const focusableElements = Array.from(document.querySelectorAll(FOCUSABLE_SELECTOR))
        .filter(element => !isHiddenFromView(element))
        .slice(0, MAX_FOCUS_ELEMENTS);

      if (document.querySelectorAll(FOCUSABLE_SELECTOR).length > MAX_FOCUS_ELEMENTS) {
        checkNotes.push('Focus Visible: only the first ' + MAX_FOCUS_ELEMENTS + ' focusable elements were tested.');
      }

      for (const element of focusableElements) {
        if (showsTextCursor(element)) continue; // the cursor shows the focus

        // Style with nothing focused.
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        // Hidden inner elements are left out: nobody sees them change.
        const innerElements = Array.from(element.querySelectorAll('*'))
          .slice(0, MAX_INNER_FOCUS_ELEMENTS)
          .filter(inner => !isHiddenFromView(inner));
        const unfocusedLook = takeStyleSnapshot(element, innerElements);

        // Style while focused. User-flow scans click with the mouse, after
        // which Chrome hides :focus-visible styles; focusVisible asks it to
        // show the style keyboard users get. Normal scans press Tab first
        // instead, and must NOT pass focusVisible at all: false would force
        // Chrome to hide the style.
        const isFlowScan = !!(window.__wcagCheckOptions || {}).focusCheckLast;
        element.focus(isFlowScan ? { preventScroll: true, focusVisible: true } : { preventScroll: true });
        if (document.activeElement !== element) continue; // could not take focus
        const focusedLook = takeStyleSnapshot(element, innerElements);
        element.blur();

        if (unfocusedLook === focusedLook) {
          // Nothing changed on focus: keyboard users cannot see where they are.
          const outlineRemoved = getComputedStyle(element).outlineStyle === 'none';
          addFinding(counter, {
            ruleId: '2.4.7', type: 'warning', element,
            message: 'No visible change when this element gets keyboard focus' +
              (outlineRemoved ? ' (the focus outline seems to be removed with outline: none)' : '') +
              '. Confirm with the Tab key.'
          });
        }
      }
    } finally {
      // Always clean up, even if something above failed.
      noAnimationStyle.remove();
      // Leave nothing focused: a focused "skip to content" link would
      // stay visible and confuse the checks that run after this one.
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }
  }

  // -------------------------------------------------------------------
  // Check 8 — 2.5.8 Target Size (Minimum): click targets ≥ 24×24 px.
  // -------------------------------------------------------------------
  function checkTargetSize() {
    const counter = { error: 0, warning: 0 };

    // Collect every visible target together with its position on screen.
    const targets = Array.from(document.querySelectorAll(INTERACTIVE_SELECTOR))
      .filter(element => !isHiddenFromView(element))
      .map(element => ({ element, box: element.getBoundingClientRect() }))
      .slice(0, MAX_TARGETS_FOR_SPACING);

    // True for links that sit inside a sentence: WCAG excludes these.
    const isInlineTextLink = element => {
      if (element.tagName !== 'A') return false;
      if (getComputedStyle(element).display !== 'inline') return false;
      const parentText = normaliseText(element.parentElement ? element.parentElement.textContent : '');
      const linkText = normaliseText(element.textContent);
      return parentText.length > linkText.length; // there is other text around it
    };

    // Distance from a point to the nearest edge of a rectangle (0 if inside).
    const distanceFromPointToBox = (x, y, box) => {
      const dx = Math.max(box.left - x, 0, x - box.right);
      const dy = Math.max(box.top - y, 0, y - box.bottom);
      return Math.hypot(dx, dy);
    };

    const radius = MIN_TARGET_SIZE_PX / 2; // the 24px circle has a 12px radius

    for (const target of targets) {
      const { element, box } = target;
      const isUndersized = box.width < MIN_TARGET_SIZE_PX || box.height < MIN_TARGET_SIZE_PX;
      if (!isUndersized) continue;
      if (isInlineTextLink(element)) continue;            // exception: inline link
      if (element.closest('label') && element.matches('input')) continue; // label enlarges the target

      // Spacing exception: a small target is fine if a 24px circle drawn
      // around its centre does not touch any other target.
      const centreX = box.left + box.width / 2;
      const centreY = box.top + box.height / 2;
      const crowded = targets.some(other => {
        if (other === target || other.element.contains(element) || element.contains(other.element)) return false;
        const otherIsSmall = other.box.width < MIN_TARGET_SIZE_PX || other.box.height < MIN_TARGET_SIZE_PX;
        if (otherIsSmall) {
          // Two small targets: their circles must not overlap.
          const otherCentreX = other.box.left + other.box.width / 2;
          const otherCentreY = other.box.top + other.box.height / 2;
          return Math.hypot(centreX - otherCentreX, centreY - otherCentreY) < MIN_TARGET_SIZE_PX;
        }
        return distanceFromPointToBox(centreX, centreY, other.box) < radius;
      });
      if (!crowded) continue;

      // Unstyled native checkboxes/radios are a browser default (exception),
      // so only warn about them.
      const isNativeToggle = element.matches('input[type="checkbox"], input[type="radio"]');
      addFinding(counter, {
        ruleId: '2.5.8', type: isNativeToggle ? 'warning' : 'error', element,
        message: 'Target is ' + Math.round(box.width) + '×' + Math.round(box.height) +
          'px and too close to other targets. Make it at least 24×24px or add space around it.'
      });
    }
  }

  // -------------------------------------------------------------------
  // Check 9 — 2.5.3 Label in Name: the spoken name must include the
  // visible text, so voice-control users can say what they see.
  // -------------------------------------------------------------------
  function checkLabelInName() {
    const counter = { error: 0, warning: 0 };

    for (const element of document.querySelectorAll('[aria-label], [aria-labelledby]')) {
      if (!element.matches(INTERACTIVE_SELECTOR)) continue;   // only controls matter here
      if (isHiddenFromScreenReaders(element)) continue;

      // Visible text: what a sighted user reads on the control
      // (screen-reader-only text is left out).
      let visibleText = getVisibleText(element);
      if (element.matches('input[type="submit"], input[type="button"], input[type="reset"]')) {
        visibleText = normaliseText(element.value);
      }
      // Ignore icons and single symbols like "×" or "›".
      if (visibleText.length < 2 || !/[a-z0-9]/i.test(visibleText)) continue;

      // Compare words only: voice control ignores punctuation, so
      // "Story - What" and "Story What" count as the same label.
      // (\p{L} = any letter in any language, \p{N} = any digit.)
      const wordsOnly = text => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

      const { name } = getAccessibleName(element);
      if (name && !wordsOnly(name).includes(wordsOnly(visibleText))) {
        addFinding(counter, {
          ruleId: '2.5.3', type: 'error', element,
          message: 'Visible text "' + visibleText + '" is not part of the accessible name "' + name +
            '". Start the aria-label with the visible text.'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 10 — 3.1.1 Language of Page: <html lang> must be valid.
  // -------------------------------------------------------------------
  function checkPageLanguage() {
    const counter = { error: 0, warning: 0 };
    const html = document.documentElement;
    const lang = (html.getAttribute('lang') || '').trim();

    if (!lang) {
      addFinding(counter, {
        ruleId: '3.1.1', type: 'error', element: html,
        message: 'The <html> element has no lang attribute, e.g. <html lang="en">.'
      });
    } else if (!LANG_CODE_PATTERN.test(lang)) {
      addFinding(counter, {
        ruleId: '3.1.1', type: 'error', element: html,
        message: 'The lang value "' + lang + '" is not a valid language code (e.g. "en" or "en-GB").'
      });
    }
  }

  // -------------------------------------------------------------------
  // Check 11 — 1.3.5 Identify Input Purpose: personal-data fields need
  // a correct autocomplete value so browsers can fill them in.
  // -------------------------------------------------------------------
  function checkAutocomplete() {
    const counter = { error: 0, warning: 0 };

    for (const field of document.querySelectorAll('input, select, textarea')) {
      if (field.tagName === 'INPUT' && NON_TEXT_INPUT_TYPES.has(field.type)) continue;
      if (['checkbox', 'radio', 'file', 'range', 'color'].includes(field.type)) continue;
      if (isHiddenFromView(field)) continue;

      const autocomplete = normaliseText(field.getAttribute('autocomplete'));

      // A) If autocomplete is set, check that every word in it is valid.
      if (autocomplete && autocomplete !== 'on' && autocomplete !== 'off') {
        const words = autocomplete.split(' ');
        const fieldWord = words[words.length - 1];
        const extraWords = words.slice(0, -1).filter(word =>
          !word.startsWith('section-') && !AUTOCOMPLETE_PREFIX_WORDS.has(word));
        if (!VALID_AUTOCOMPLETE_FIELDS.has(fieldWord) || extraWords.length > 0) {
          addFinding(counter, {
            ruleId: '1.3.5', type: 'error', element: field,
            message: 'autocomplete="' + autocomplete + '" is not a valid value, so browsers cannot autofill it.'
          });
        }
        continue;
      }

      // B) No autocomplete: guess whether the field asks for personal data
      // by looking at its type, name, id and label text.
      const description = [
        field.type, field.name, field.id, getAccessibleName(field).name
      ].join(' ');
      const hint = field.type === 'email' ? [null, 'email']
        : field.type === 'tel' ? [null, 'tel']
        : PERSONAL_FIELD_HINTS.find(([pattern]) => pattern.test(description));
      if (!hint) continue;

      addFinding(counter, {
        ruleId: '1.3.5', type: 'warning', element: field,
        message: (autocomplete === 'off' ? 'autocomplete="off" blocks autofill on a field that'
          : 'No autocomplete attribute on a field that') +
          ' looks like personal data. If it asks for the user\'s own details, add autocomplete="' +
          hint[1] + '".'
      });
    }
  }

  // -------------------------------------------------------------------
  // Check 12 — 1.3.1 Info and Relationships: headings must form a
  // sensible outline (one main heading, no skipped levels, not empty).
  // -------------------------------------------------------------------
  function checkHeadingStructure() {
    const counter = { error: 0, warning: 0 };
    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'))
      .filter(heading => !isHiddenFromScreenReaders(heading));

    // The level of a heading: from the tag (h3 → 3) or aria-level.
    const levelOf = heading => {
      if (heading.getAttribute('role') === 'heading') {
        return parseInt(heading.getAttribute('aria-level'), 10) || 2; // ARIA default is 2
      }
      return parseInt(heading.tagName.slice(1), 10);
    };

    // No headings at all: good practice to have them, but WCAG does not
    // demand it (a simple page may need none). So it is a note, not a finding.
    if (headings.length === 0) {
      checkNotes.push('Best practice: the page has no headings. Headings help people skim and navigate the page.');
      return;
    }

    // Headings exist, but there is no main heading.
    if (!headings.some(heading => levelOf(heading) === 1)) {
      addFinding(counter, {
        ruleId: '1.3.1', relatedRuleIds: ['2.4.6'], type: 'warning', element: headings[0],
        message: 'The page has no level 1 heading (<h1>) describing its main topic.'
      });
    }

    let previousLevel = 0;
    for (const heading of headings) {
      const level = levelOf(heading);

      // Empty headings are announced as "heading" with nothing after it.
      if (!getAccessibleName(heading).name) {
        addFinding(counter, {
          ruleId: '1.3.1', relatedRuleIds: ['2.4.6'], type: 'error', element: heading,
          message: 'Heading is empty.'
        });
      }

      // Jumping down more than one level (e.g. h2 → h4) breaks the outline.
      if (previousLevel > 0 && level > previousLevel + 1) {
        addFinding(counter, {
          ruleId: '1.3.1', type: 'warning', element: heading,
          message: 'Heading level skips from h' + previousLevel + ' to h' + level + '.'
        });
      }
      previousLevel = level;
    }
  }

  // -------------------------------------------------------------------
  // Check 13 — 4.1.2 Name, Role, Value: ARIA must be valid and every
  // control must have a name.
  // -------------------------------------------------------------------
  function checkAriaUsage() {
    const counter = { error: 0, warning: 0 };

    for (const element of document.querySelectorAll('*')) {
      // A) Unknown role values (typos like role="buton").
      const roleValue = normaliseText(element.getAttribute('role'));
      const roles = roleValue ? roleValue.split(' ') : [];
      const isKnownRole = role => VALID_ARIA_ROLES.has(role) || role.startsWith('doc-') || role.startsWith('graphics-');
      if (roles.length > 0 && !roles.some(isKnownRole)) {
        addFinding(counter, {
          ruleId: '4.1.2', type: 'error', element,
          message: 'role="' + roleValue + '" is not a valid ARIA role.'
        });
      }

      // B) Unknown aria-* attributes (typos like aria-lable).
      for (const attribute of element.attributes) {
        if (attribute.name.startsWith('aria-') && !VALID_ARIA_ATTRIBUTES.has(attribute.name)) {
          addFinding(counter, {
            ruleId: '4.1.2', type: 'error', element,
            message: '"' + attribute.name + '" is not a valid ARIA attribute.'
          });
        }
      }

      // C) aria-labelledby / aria-describedby must point to real ids.
      for (const attributeName of ['aria-labelledby', 'aria-describedby']) {
        const idList = element.getAttribute(attributeName);
        if (!idList) continue;
        const missingIds = idList.trim().split(/\s+/).filter(id => !document.getElementById(id));
        if (missingIds.length > 0) {
          addFinding(counter, {
            ruleId: '4.1.2', relatedRuleIds: ['1.3.1'], type: 'error', element,
            message: attributeName + ' points to id(s) that do not exist: ' + missingIds.join(', ') + '.'
          });
        }
      }

      // D) aria-hidden="true" on something that can still be focused:
      // keyboard users land on it, but screen readers say nothing.
      if (element.getAttribute('aria-hidden') === 'true') {
        const focusableInside = element.matches(FOCUSABLE_SELECTOR) ? element
          : element.querySelector(FOCUSABLE_SELECTOR);
        if (focusableInside && !isHiddenFromView(focusableInside) &&
            focusableInside.getAttribute('tabindex') !== '-1') {
          addFinding(counter, {
            ruleId: '4.1.2', type: 'error', element,
            message: 'aria-hidden="true" hides a focusable element from screen readers. ' +
              'Remove aria-hidden or make the element unfocusable (tabindex="-1").'
          });
        }
      }

      // E) Custom widgets must report their state (e.g. checked or not).
      const firstRole = roles[0];
      const isNativeControl = ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName);
      const requiredState = REQUIRED_ARIA_STATE_BY_ROLE[firstRole];
      if (requiredState && !isNativeControl && !element.hasAttribute(requiredState)) {
        addFinding(counter, {
          ruleId: '4.1.2', type: 'error', element,
          message: 'role="' + firstRole + '" needs ' + requiredState + ' so its state can be announced.'
        });
      }
    }

    // F) Buttons and other controls need a name. (Links and form fields
    // are covered by their own checks above.)
    const controlSelector = 'button, input[type="submit"], input[type="button"], input[type="reset"], [role]';
    for (const control of document.querySelectorAll(controlSelector)) {
      const role = (control.getAttribute('role') || '').split(' ')[0];
      const isButton = control.matches('button, input[type="submit"], input[type="button"], input[type="reset"]');
      const needsName = isButton || (ROLES_THAT_NEED_A_NAME.has(role) &&
        !['link', 'textbox', 'searchbox', 'combobox'].includes(role));
      if (!needsName || isHiddenFromScreenReaders(control)) continue;
      if (!getAccessibleName(control).name) {
        addFinding(counter, {
          ruleId: '4.1.2', type: 'error', element: control,
          message: 'This ' + (role || 'button') + ' has no accessible name. Add visible text or an aria-label.'
        });
      }
    }
  }

  // -------------------------------------------------------------------
  // Check 14 — 3.3.8 Accessible Authentication (Minimum): login fields
  // must allow pasting, so people can use password managers.
  // We send a fake "paste" event and see whether the page cancels it.
  // -------------------------------------------------------------------
  function checkPasteBlocking() {
    const counter = { error: 0, warning: 0 };

    // Password fields, plus user-name / one-time-code fields of login forms.
    const loginFields = new Set(document.querySelectorAll(
      'input[type="password"], input[autocomplete~="username"], input[autocomplete~="one-time-code"], input[autocomplete~="current-password"]'
    ));
    for (const passwordField of document.querySelectorAll('input[type="password"]')) {
      const form = passwordField.form;
      if (!form) continue;
      for (const field of form.querySelectorAll('input[type="email"], input[type="text"]')) loginFields.add(field);
    }

    for (const field of loginFields) {
      if (isHiddenFromView(field) || field.disabled) continue;
      const originalValue = field.value; // restore it afterwards

      try {
        // A paste event the page's own code can cancel, just like a real one.
        const pasteEvent = new ClipboardEvent('paste', {
          bubbles: true, cancelable: true, clipboardData: new DataTransfer()
        });
        field.dispatchEvent(pasteEvent);

        if (pasteEvent.defaultPrevented) {
          addFinding(counter, {
            ruleId: '3.3.8', type: 'error', element: field,
            message: 'Pasting into this login field is blocked. Allow paste so people can use password managers.'
          });
        }
      } catch (error) {
        // Very old or unusual pages may not support ClipboardEvent; skip.
        checkNotes.push('Accessible Authentication: paste test failed on one field (' + error.message + ').');
      } finally {
        field.value = originalValue;
      }
    }
  }

  // ===================================================================
  // Run every check. If one check crashes, record it and carry on with
  // the others, so one bad page element cannot stop the whole scan.
  // ===================================================================
  const checks = [
    ['Images have text alternatives (1.1.1)', checkImageAlternatives],
    ['Form fields have labels (1.3.1, 3.3.2, 4.1.2)', checkFormLabels],
    ['Text colour contrast (1.4.3)', checkTextContrast],
    ['Zoom is not blocked (1.4.4)', checkViewportZoom],
    ['Page has a title (2.4.2)', checkPageTitle],
    ['Links have meaningful text (2.4.4)', checkLinkText],
    ['Keyboard focus is visible (2.4.7)', checkFocusVisible],
    ['Targets are large enough (2.5.8)', checkTargetSize],
    ['Visible label is in the name (2.5.3)', checkLabelInName],
    ['Page language is set (3.1.1)', checkPageLanguage],
    ['Personal fields use autocomplete (1.3.5)', checkAutocomplete],
    ['Heading structure (1.3.1)', checkHeadingStructure],
    ['ARIA is valid and controls have names (4.1.2)', checkAriaUsage],
    ['Login fields allow paste (3.3.8)', checkPasteBlocking]
  ];

  // User-flow scans (flows.js) ask for the focus check to run last: it
  // moves focus to every element, which can close an open menu or dialog
  // before the other checks have looked at it. Normal scans keep the order.
  const runOptions = window.__wcagCheckOptions || {};
  if (runOptions.focusCheckLast) {
    const focusCheckIndex = checks.findIndex(([, checkFunction]) => checkFunction === checkFocusVisible);
    checks.push(checks.splice(focusCheckIndex, 1)[0]);
  }

  // Adds a note when a check found more than the report can list.
  function noteLeftOutFindings(label) {
    const parts = [];
    if (leftOut.error > 0) parts.push(leftOut.error + ' more errors');
    if (leftOut.warning > 0) parts.push(leftOut.warning + ' more to review');
    if (parts.length === 0) return;
    checkNotes.push(label + ': only the first ' + MAX_FINDINGS_PER_TYPE + ' of each type are listed. Not listed: ' + parts.join(' and ') + '.');
  }

  const checksRun = [];
  for (const [label, checkFunction] of checks) {
    leftOut = { error: 0, warning: 0 };
    try {
      checkFunction();
      checksRun.push({ label, status: 'done' });
    } catch (error) {
      // Report the crash instead of failing the whole scan.
      checksRun.push({ label, status: 'failed', error: String(error && error.message || error) });
    }
    noteLeftOutFindings(label);
  }

  // This object is what page.evaluate() hands back to Node.
  return { findings, checksRun, notes: checkNotes };
})();
