// =====================================================================
// main.ts — the very first file Angular runs.
// =====================================================================
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';

// Start the Angular app using AppComponent as the root, with the
// settings from app.config.ts. Log any start-up error to the console.
bootstrapApplication(AppComponent, appConfig)
  .catch(error => console.error(error));
