import type { ReactNode } from 'react';

export function SettingRow({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <div className="settings-row">
    <div><strong>{title}</strong>{note && <p>{note}</p>}</div>
    {children}
  </div>;
}

export function SettingSwitch({ label, checked, disabled, change }: {
  label: string; checked: boolean; disabled?: boolean; change: (checked: boolean) => void;
}) {
  return <input type="checkbox" className="switch" role="switch" aria-label={label} checked={checked}
    disabled={disabled} onChange={event => change(event.target.checked)} />;
}

export function SettingSelect<T extends string>({ label, value, options, disabled, change }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; disabled?: boolean; change: (value: T) => void;
}) {
  return <select aria-label={label} value={value} disabled={disabled} onChange={event => {
    const option = options.find(([id]) => id === event.target.value);
    if (option) change(option[0]);
  }}>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>;
}
