import { useState } from 'react';

interface FileManagementProps {
  trashName: string;
  disabled: boolean;
  onConfirm(keepRecovery: boolean): void;
  onCancel(): void;
}

export function TaskFileManagement({ trashName, disabled, onConfirm, onCancel }: FileManagementProps) {
  const [keepRecovery, setKeepRecovery] = useState(false);
  return <section className="task-issue task-trash-confirm">
    <p>将此任务的成品移入{trashName}。</p>
    <label><input type="checkbox" checked={keepRecovery} onChange={e => setKeepRecovery(e.target.checked)} />保留恢复文件用于再次发布成品</label>
    <div className="task-buttons">
      <button className="task-danger" disabled={disabled} onClick={() => onConfirm(keepRecovery)}>确认移入{trashName}</button>
      <button className="ghost" onClick={onCancel}>保留成品</button>
    </div>
  </section>;
}
