// =====================================================================
// app.config.ts
// ---------------------------------------------------------------------
// App-wide settings ("providers") that Angular sets up once at start.
// =====================================================================
import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';

export const appConfig: ApplicationConfig = {
  providers: [
    // Logs errors that nothing else caught, so they are never silent.
    provideBrowserGlobalErrorListeners(),

    // Updates the screen automatically after clicks, timers and HTTP
    // answers. eventCoalescing groups quick events into one update.
    provideZoneChangeDetection({ eventCoalescing: true }),

    // Makes HttpClient available, used by ScannerApiService.
    provideHttpClient()
  ]
};
