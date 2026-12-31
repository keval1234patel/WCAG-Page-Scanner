// =====================================================================
// flow-list.component.ts
// ---------------------------------------------------------------------
// Lists the user flows saved in scanner-api/flows/ with a "Run" button
// each. A flow opens menus, dialogs and later form steps and scans them,
// which a normal page scan cannot reach. It only tells the parent which
// flow to run; the parent asks the API.
// =====================================================================
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FlowInfo } from '../../models/scan-report.model';

// @Component tells Angular this class is a UI component
@Component({
  selector: 'app-flow-list',     // the HTML tag used to place this component
  standalone: true,              // modern Angular — no NgModule needed
  templateUrl: './flow-list.component.html',
  styleUrls: ['./flow-list.component.scss']
})
export class FlowListComponent {

  // The flows to list, passed in by the parent.
  @Input({ required: true }) flows!: FlowInfo[];

  // Name of the flow running now (its button shows a spinner), or null.
  @Input() runningFlowName: string | null = null;

  // True while any scan, crawl or flow runs: all Run buttons are locked.
  @Input() isBusy = false;

  // Tells the parent which flow to run.
  @Output() runRequested = new EventEmitter<string>();
}
