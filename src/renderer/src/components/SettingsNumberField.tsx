import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface SettingsNumberFieldProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max?: number;
  mono?: boolean;
  onCommit: (nextValue: number) => Promise<void> | void;
  registerFlush?: (flush: () => void) => () => void;
}

export function SettingsNumberField({
  id,
  label,
  value,
  min,
  max,
  mono = false,
  onCommit,
  registerFlush,
}: SettingsNumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const latestRef = useRef({ value, onCommit });

  useEffect(() => {
    latestRef.current = { value, onCommit };
  }, [value, onCommit]);

  const commit = useCallback(() => {
    const raw = draftRef.current;
    if (raw === null) return;
    draftRef.current = null;

    const trimmed = raw.trim();
    const parsed = trimmed.length > 0 ? Number(trimmed) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed === latestRef.current.value) {
      setDraft(null);
      return;
    }

    void Promise.resolve(latestRef.current.onCommit(parsed))
      .catch(() => undefined)
      .finally(() => {
        if (draftRef.current === null) setDraft(null);
      });
  }, []);

  useEffect(() => registerFlush?.(commit), [registerFlush, commit]);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape' && draftRef.current !== null) {
      event.preventDefault();
      event.stopPropagation();
      draftRef.current = null;
      setDraft(null);
    }
  }

  return (
    <div className="field-group">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={mono ? 'field-input field-input--mono' : 'field-input'}
        type="number"
        min={min}
        max={max}
        value={draft ?? String(value)}
        onChange={(e) => {
          draftRef.current = e.target.value;
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
}
