// =====================================================================
// flow-results.component.ts
// ---------------------------------------------------------------------
// Shows the result of a user flow: every step with what happened, the
// keyboard/behaviour checks (e.g. "focus moves into the dialog"), and a
// "View" button for each scanned state (menu open, dialog open…).
// It only displays what the parent passes in.
// =====================================================================
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { DatePipe } from '@angular/common'; // for formatting dates
import { FlowCheck, FlowRun, FlowRunStep } from '../../models/scan-report.model';

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-flow-results',  // the HTML tag used to place this component
  standalone: true,              // modern Angular — no NgModule needed
  imports: [DatePipe],
  templateUrl: './flow-results.component.html',
  styleUrls: ['./flow-results.component.scss']
})
export class FlowResultsComponent {

  // The flow result to show. "!" tells TypeScript the parent always sets it.
  @Input({ required: true }) run!: FlowRun;

  // The scan number whose report is open below, to highlight its row.
  @Input() selectedScanNumber: number | null = null;

  // Tells the parent to open the report of one scanned state.
  @Output() scanSelected = new EventEmitter<number>();

  // Keyboard/behaviour checks that failed: shown at the top, they are findings.
  get failedChecks(): FlowCheck[] {
    return this.run.checks.filter(check => !check.passed);
  }

  // A short description of what a step did, e.g. "Menu open" or "#menu-button".
  describe(step: FlowRunStep): string {
    return step.label || step.selector || step.detail || '';
  }

  // The result column: scan numbers, PASS/FAIL for checks, or the status.
  result(step: FlowRunStep): string {
    if (step.status === 'failed') return 'Failed: ' + (step.error || '');
    if (step.scanNumber) return step.errors + ' errors, ' + step.warnings + ' to review';
    if (step.passed === true) return 'Passed';
    if (step.passed === false) return 'Failed check';
    return step.status === 'done' ? 'Done' : step.status;
  }

  // Bootstrap colour class for the status badge.
  statusClass(): string {
    return this.run.status === 'done' ? 'text-bg-success' : this.run.status === 'failed' ? 'text-bg-danger' : 'text-bg-primary';
  }
}
