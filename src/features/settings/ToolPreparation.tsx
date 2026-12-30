import type { Controller } from '../../useDownloader';
import type { ToolInfo } from '../../../shared/contracts';
import type { ToolName } from '../../../shared/maintenance';

const purposes: Record<ToolName, string> = {
  'yt-dlp': '读取视频信息、下载媒体',
  ffmpeg: '合并音视频、转换格式',
  ffprobe: '校验媒体成品',
  node: '运行平台解析所需的 JavaScript',
};
export const toolNames = Object.keys(purposes) as ToolName[];
export function toolsReady(tools: ToolInfo[]) {
  return toolNames.every(name => tools.some(tool => tool.name === name && tool.ready));
}

export function ToolPreparation({ c }: { c: Controller }) {
  const ready = toolsReady(c.state.tools);
  return <section className="settings-section" aria-label="运行工具准备">
    <div className="settings-heading">
      <div><h3>运行组件</h3><p role="status">{ready ? '版本与运行检查通过' : c.busy ? '正在检查…' : '部分组件需要检查'}</p></div>
      <button disabled={c.busy} onClick={() => void c.check()}>重新检测</button>
    </div>
    {toolNames.map(name => {
      const tool = c.state.tools.find(item => item.name === name);
      return <div className="settings-row" key={name}>
        <div><strong>{name === 'node' ? 'Node.js 运行环境' : name}</strong>{tool?.version && <span className="tool-version">{tool.version}</span>}
          <p>{!tool?.ready && tool?.issue ? tool.issue : purposes[name]}</p></div>
        {tool?.ready ? <span className="settings-ok">{tool.integrity === 'sha256' ? 'SHA256 已校验' : tool.integrity ? '签名已校验' : '已就绪'}</span> : <button className="ghost" disabled={c.busy || c.queuePending}
          onClick={() => void c.act(() => window.desktop.selectTool(name))}>选择 {name}</button>}
      </div>;
    })}
    <details className="settings-details"><summary>组件详情</summary>
      {toolNames.map(name => {
        const tool = c.state.tools.find(item => item.name === name);
        return <div key={name} className="tool-detail"><strong>{name}</strong><code title={tool?.path}>{tool?.path ?? '未找到'}</code>
          <div className="settings-actions">
            {tool?.ready && <button disabled={c.busy || c.queuePending} onClick={() => void c.act(() => window.desktop.selectTool(name))}>更换 {name}</button>}
            <button className="ghost" onClick={() => void c.act(() => window.desktop.openHelp(name))}>官方说明</button>
          </div>
        </div>;
      })}
    </details>
  </section>;
}
