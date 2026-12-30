import { useState } from 'react';
import type { DesktopApi, Reply } from '../../../shared/contracts';
import type { Controller } from '../../useDownloader';

type FileOptions = Omit<Parameters<DesktopApi['taskFile']>[0], 'id'>;
interface FileIssue { message: string; canOpenFolder: boolean }

export function useTaskFiles(id: string, c: Controller) {
  const [fileIssue, setFileIssue] = useState<FileIssue>();
  const [message, setMessage] = useState('');
  const perform = (operation: () => Promise<Reply<void | boolean>>, note?: string, canOpenFolder = false, success?: () => void) => c.act(async () => {
    setFileIssue(undefined);
    setMessage('');
    const result = await operation();
    if (!result.ok) {
      if (['OUTPUT_DELETE_PARTIAL', 'OUTPUT_DELETE_RECOVERY', 'OUTPUT_DELETE_RECORD'].includes(result.error.code)) {
        success?.();
        c.focusTask(id);
        // The change may move the task out of the selected view.
        if (result.error.code !== 'OUTPUT_DELETE_PARTIAL') return result;
      } else setFileIssue({ message: result.error.message, canOpenFolder });
    } else if (result.value !== false) { if (note) setMessage(note); success?.(); }
    return { ok: true, value: undefined };
  });
  const file = (options: FileOptions = {}) => perform(() => window.desktop.taskFile({ id, ...options }),
    options.operation === 'copy' ? '已复制文件路径' : undefined, options.output !== undefined);
  return {
    file, fileIssue, message,
    relink: () => perform(() => window.desktop.relinkTask({ id }), '已完成文件位置校验'),
    clear: () => perform(() => window.desktop.cleanRecovery({ expiredOnly: false, id }), '已清理此任务恢复文件'),
    trash: (keepRecovery: boolean, done: () => void) => perform(() => window.desktop.deleteOutputs({ id, keepRecovery }),
      keepRecovery ? '成品已移入，恢复文件继续保留' : '成品已移入，恢复文件已清理', false, done),
  };
}

export function TaskFileRecovery({ issue, openFolder, relink }: { issue: FileIssue; openFolder(): void; relink(): void }) {
  return <div className="task-issue" role="alert">
    <p>{issue.message}</p>
    {issue.canOpenFolder && <div className="task-buttons">
      <button onClick={openFolder}>打开文件夹</button><button onClick={relink}>关联移动后的文件夹</button>
    </div>}
  </div>;
}
