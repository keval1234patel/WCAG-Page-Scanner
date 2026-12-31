// =====================================================================
// rules.js
// ---------------------------------------------------------------------
// Loads the WCAG 2.2 rule list (WCAG22-Rules.json, made in an earlier
// step) so the scanner can attach the rule's name, level and plain-
// language description to every problem it finds.
// =====================================================================
const fs = require('fs');
const path = require('path');

// The rules file lives in the project root, one folder above scanner-api.
// It can be moved by setting the WCAG_RULES_FILE environment variable.
const RULES_FILE_PATH = process.env.WCAG_RULES_FILE ||
  path.join(__dirname, '..', '..', 'WCAG22-Rules.json');

// Reads the rules file once and builds a lookup table: "1.4.3" → rule.
// Returns an empty table (and logs a warning) if the file is missing,
// so the scanner still works, just with less detail in its results.
function loadRulesById() {
  const rulesById = new Map();
  try {
    const fileContent = fs.readFileSync(RULES_FILE_PATH, 'utf8');
    const rulesData = JSON.parse(fileContent);
    for (const rule of rulesData.rules || []) {
      rulesById.set(rule.id, rule);
    }
  } catch (error) {
    // File missing or broken JSON: carry on without rule details.
    console.warn('[rules] Could not read ' + RULES_FILE_PATH + ': ' + error.message);
  }
  return rulesById;
}

// The table is built once when the server starts and reused afterwards.
const rulesById = loadRulesById();

// Returns the short facts about one rule that the report needs,
// or a placeholder when the rule is not in the file.
function getRuleSummary(ruleId) {
  const rule = rulesById.get(ruleId);
  if (!rule) {
    return { id: ruleId, name: 'Unknown rule', level: '?', description: '', automation: '' };
  }
  return {
    id: rule.id,
    name: rule.name,
    level: rule.level,
    principle: rule.principle,
    description: rule.description,
    automation: rule.automation,
    // Link straight to the W3C "Understanding" page for this rule.
    understandingUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/' + toUnderstandingSlug(rule.name)
  };
}

// Turns a rule name into the slug W3C uses in its URLs,
// e.g. "Contrast (Minimum)" → "contrast-minimum".
function toUnderstandingSlug(ruleName) {
  return ruleName
    .toLowerCase()
    .replace(/[()]/g, '')        // drop brackets
    .replace(/[^a-z0-9]+/g, '-') // spaces and symbols become dashes
    .replace(/^-|-$/g, '');      // no dash at the start or end
}

module.exports = { getRuleSummary };
