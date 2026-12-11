import { t } from './i18n';
import { onTap } from './tap';

/**
 * The forced update (core/AppUpdate): a screen over the whole game, with no
 * way to close it. Its button opens the App Store page of the app (the
 * native app hands links to other sites to the system).
 */
export function showUpdateScreen(parent: HTMLElement, storeUrl: string): void {
  if (parent.querySelector('.update-screen')) return;
  const screen = document.createElement('div');
  screen.className = 'screen update-screen';
  screen.innerHTML = `
    <div class="panel">
      <h2>${t('update.title')}</h2>
      <p class="update-text">${t('update.text')}</p>
      <button class="play update" type="button">${t('update.button')}</button>
    </div>`;
  const button = screen.querySelector<HTMLButtonElement>('.update');
  if (button) onTap(button, () => window.location.assign(storeUrl));
  parent.append(screen);
}

/**
 * "Updating…" over the whole game while the iOS app downloads or switches
 * to a new web bundle (core/LiveUpdate). The page reloads after it.
 */
export function showUpdating(parent: HTMLElement): void {
  if (parent.querySelector('.updating-screen')) return;
  const screen = document.createElement('div');
  screen.className = 'screen updating-screen';
  screen.setAttribute('role', 'status');
  screen.innerHTML = `<p class="updating-text">${t('update.updating')}</p>`;
  parent.append(screen);
}

export function hideUpdating(parent: HTMLElement): void {
  parent.querySelector('.updating-screen')?.remove();
}
