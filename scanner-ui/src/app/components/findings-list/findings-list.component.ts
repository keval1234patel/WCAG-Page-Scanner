// =====================================================================
// findings-list.component.ts
// ---------------------------------------------------------------------
// Lists every problem from a scan, grouped by WCAG rule, with filters
// for "errors / to review" and for the WCAG level.
// =====================================================================
import { Component, Input, OnChanges } from '@angular/core';
import { FormsModule } from '@angular/forms'; // needed for [(ngModel)] on the filters
import { Finding, FindingType, RuleGroup, WcagLevel } from '../../models/scan-report.model';

// Which findings to show: everything, only errors, or only warnings.
type TypeFilter = 'all' | FindingType;

// Which WCAG level to show: all of them, or just A or AA.
type LevelFilter = 'all' | WcagLevel;

// How long the "Copied" label stays on a copy button (milliseconds).
const COPIED_LABEL_DURATION_MS = 2000;

// When there are this many rule groups or fewer, open them all at once
// (with more, they start closed so the list stays short).
const OPEN_ALL_GROUPS_LIMIT = 4;

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-findings-list', // the HTML tag used to place this component
  standalone: true,              // modern Angular — no NgModule needed
  imports: [FormsModule],
  templateUrl: './findings-list.component.html',
  styleUrls: ['./findings-list.component.scss']
})
export class FindingsListComponent implements OnChanges {

  // All findings of the current report, set by the parent.
  @Input({ required: true }) findings: Finding[] = [];

  // The filter choices, bound to the radio buttons and the dropdown.
  typeFilter: TypeFilter = 'all';
  levelFilter: LevelFilter = 'all';

  // The groups currently shown, after filtering (rebuilt on every change).
  visibleGroups: RuleGroup[] = [];

  // Number of findings shown after filtering, for the "Showing X of Y" text.
  visibleCount = 0;

  // The id of the finding whose selector was just copied ("Copied" label).
  copiedFindingId: number | null = null;

  // ngOnChanges runs whenever the parent passes in new findings
  // (i.e. after every new scan): reset the filters and rebuild the list.
  ngOnChanges(): void {
    this.typeFilter = 'all';
    this.levelFilter = 'all';
    this.applyFilters();
  }

  // Rebuilds visibleGroups from the findings and the current filters.
  // Called on start and whenever a filter changes.
  applyFilters(): void {
    const matching = this.findings.filter(finding =>
      (this.typeFilter === 'all' || finding.type === this.typeFilter) &&
      (this.levelFilter === 'all' || finding.rule.level === this.levelFilter)
    );
    this.visibleCount = matching.length;
    this.visibleGroups = this.groupByRule(matching);
  }

  // Puts findings of the same rule together and sorts the groups by
  // rule number (1.1.1, 1.3.1, … 4.1.2), so the list follows WCAG order.
  private groupByRule(findings: Finding[]): RuleGroup[] {
    const groupsById = new Map<string, RuleGroup>();
    for (const finding of findings) {
      let group = groupsById.get(finding.ruleId);
      if (!group) {
        group = { rule: finding.rule, findings: [], errorCount: 0, warningCount: 0 };
        groupsById.set(finding.ruleId, group);
      }
      group.findings.push(finding);
      if (finding.type === 'error') group.errorCount++;
      else group.warningCount++;
    }
    return Array.from(groupsById.values()).sort((a, b) => this.compareRuleIds(a.rule.id, b.rule.id));
  }

  // Compares "1.4.10" and "1.4.3" as numbers (so 1.4.3 comes first),
  // not as text (where "1.4.10" would come first).
  private compareRuleIds(first: string, second: string): number {
    const firstParts = first.split('.').map(Number);
    const secondParts = second.split('.').map(Number);
    for (let index = 0; index < Math.max(firstParts.length, secondParts.length); index++) {
      const difference = (firstParts[index] || 0) - (secondParts[index] || 0);
      if (difference !== 0) return difference;
    }
    return 0;
  }

  // True when a group should start opened (only when there are few groups).
  shouldOpenGroup(): boolean {
    return this.visibleGroups.length <= OPEN_ALL_GROUPS_LIMIT;
  }

  // Copies an element's CSS selector, so the user can paste it into the
  // browser's DevTools to find the element. Shows "Copied" for a moment.
  copySelector(finding: Finding): void {
    if (!finding.selector) return;
    navigator.clipboard.writeText(finding.selector)
      .then(() => {
        this.copiedFindingId = finding.id;
        setTimeout(() => (this.copiedFindingId = null), COPIED_LABEL_DURATION_MS);
      })
      .catch(() => {
        // The browser may refuse clipboard access (e.g. no permission).
        // The selector is still on screen, so the user can copy it by hand.
        console.warn('Clipboard access was refused.');
      });
  }
}
