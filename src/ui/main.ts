import './theme.css';
import { registerSW } from 'virtual:pwa-register';
import { mount } from 'svelte';
import App from './App.svelte';
import { watchForUpdates, type PendingUpdate } from './pwa/updates';

// Lint cannot see the exports of a .svelte module, so the shape App exports is stated here.
const app: { showUpdate(update: PendingUpdate): void } = mount(App, {
  target: document.getElementById('app')!,
});
watchForUpdates(registerSW, (update) => app.showUpdate(update));
