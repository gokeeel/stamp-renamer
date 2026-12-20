import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { startTheme } from './app/ui/theme';

startTheme(); // before the first paint, so a dark-mode visit never flashes white

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
