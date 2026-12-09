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
