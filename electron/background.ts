import { app, BrowserWindow, Notification, powerSaveBlocker } from 'electron';
import type { QuickGroup, Snapshot } from '../shared/contracts';
import { NotificationSummary, type DownloadNotice } from './notification-summary';
export class BackgroundRuntime {
  private blocker?: number;
  private summary = new NotificationSummary();
  constructor(private testMode = false) {}
  update(state: Snapshot, window?: BrowserWindow) {
    const job = state.job, active = !!state.queue?.activeId && ['running', 'cancelling'].includes(job?.status ?? '');
    if (active && this.blocker === undefined) this.blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!active) this.release();
    window?.setProgressBar(active ? Math.max(0.01, (job?.percent ?? 0) / 100) : -1);
    const remaining = state.queue?.tasks.filter(task => ['running', 'queued'].includes(task.status)).length ?? 0;
    app.dock?.setBadge(remaining ? String(remaining) : '');
    this.show(this.summary.update(state), window);
  }
  quickGroup(input: QuickGroup, state: Snapshot, window?: BrowserWindow) {
    this.show(this.summary.update(state, input), window);
  }
  private show(notices: DownloadNotice[], window?: BrowserWindow) {
    if (this.testMode || !notices.length || !Notification.isSupported()) return;
    for (const notice of notices) {
      const notification = new Notification({ ...notice, silent: true });
      notification.on('click', () => { window?.show(); window?.focus(); }); notification.show();
    }
  }
  release() {
    if (this.blocker !== undefined) { powerSaveBlocker.stop(this.blocker); this.blocker = undefined; }
  }
  dispose(window?: BrowserWindow) { this.summary.clear(); this.release(); window?.setProgressBar(-1); app.dock?.setBadge(''); }
}
