import { app, BrowserWindow, Notification, powerSaveBlocker } from 'electron';
import type { QuickGroup, Snapshot } from '../shared/contracts';
import { activeTaskIds, NotificationSummary, type DownloadNotice } from './notification-summary';
export class BackgroundRuntime {
  private blocker?: number;
  private summary = new NotificationSummary();
  constructor(private testMode = false) {}
  update(state: Snapshot, window?: BrowserWindow) {
    const active = activeTaskIds(state.queue);
    if (active.size && this.blocker === undefined) this.blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!active.size) this.release();
    if (window && !window.isDestroyed()) {
      const progress = active.size ? aggregateProgress(state, active) : -1;
      window.setProgressBar(progress);
    }
    if (process.platform === 'darwin') {
      const remaining = new Set(active);
      for (const task of state.queue?.tasks ?? []) {
        if (['running', 'cancelling', 'queued'].includes(task.status)) remaining.add(task.id);
      }
      app.dock?.setBadge(remaining.size ? String(remaining.size) : '');
    }
    this.show(this.summary.update(state), window);
  }
  quickGroup(input: QuickGroup, state: Snapshot, window?: BrowserWindow) {
    this.show(this.summary.update(state, input), window);
  }
  private show(notices: DownloadNotice[], window?: BrowserWindow) {
    if (this.testMode || !notices.length || !Notification.isSupported()) return;
    for (const notice of notices) {
      const notification = new Notification({ ...notice, silent: true });
      notification.on('click', () => {
        if (!window || window.isDestroyed()) return;
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      });
      notification.show();
    }
  }
  release() {
    if (this.blocker !== undefined) { powerSaveBlocker.stop(this.blocker); this.blocker = undefined; }
  }
  dispose(window?: BrowserWindow) {
    this.summary.clear();
    this.release();
    if (window && !window.isDestroyed()) window.setProgressBar(-1);
    if (process.platform === 'darwin') app.dock?.setBadge('');
  }
}

function aggregateProgress(state: Snapshot, active: ReadonlySet<string>) {
  let progress = 0;
  for (const id of active) {
    const task = state.queue?.tasks.find(item => item.id === id) ?? (state.job?.id === id ? state.job : undefined);
    const percent = task?.percent ?? 0;
    if (Number.isFinite(percent)) progress += Math.max(0, Math.min(100, percent));
  }
  return Math.max(0.01, progress / (100 * active.size));
}
