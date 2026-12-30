import { useEffect, useState } from 'react';
import type { TaskRecord } from '../../../shared/tasks';
import { Icon } from '../../Icons';

const stages = ['下载媒体', '封装整理', '校验'];

export function TaskProgress({ task }: { task: TaskRecord }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const stage = task.stageIndex ?? (task.percent >= 90 ? 2 : task.percent >= 86 ? 1 : 0);
  const percent = Math.min(100, Math.max(0, task.percent));
  const elapsed = Math.max(0, Math.floor((now - (task.phaseStartedAt ?? now)) / 1000));
  const elapsedText = elapsed >= 60 ? `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒` : `${elapsed} 秒`;
  return <div className="task-progress">
    <progress max={100} value={percent} aria-label="总体下载进度" />
    <div className="task-progress-row">
      <ol className="task-stages" aria-label="下载阶段">
        {stages.map((name, index) => <li key={name} aria-current={index === stage ? 'step' : undefined} data-complete={index < stage}>
          {index < stage ? <Icon name="check" size={12} /> : <i aria-hidden="true" />}{name}
        </li>)}
      </ol>
      <div className="task-metrics" aria-label="进度数据">
        {stage === 0 ? <>
          <span title="下载速度">{task.speedText ?? '速度计算中'}</span>
          <span title="已传输 / 总大小">{task.transferredText ?? '大小未知'}</span>
          <span>剩余 {task.etaText ?? '计算中'}</span>
        </> : <span>{task.phase} · {elapsedText}{task.stagePercent === undefined ? '' : ` · ${Math.round(task.stagePercent)}%`}</span>}
        <strong>{Math.round(percent)}%</strong>
      </div>
    </div>
  </div>;
}
