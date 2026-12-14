import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock } from 'lucide-react';
import {
  TIMEZONE_PRESETS,
  formatTimeInZone,
  getOffsetMinutesForSetting,
  getTimezoneDisplayLabel,
} from '../utils/timezone';

interface TimezonePickerProps {
  timezone: string;
  onChange: (tz: string) => void;
  align?: 'left' | 'right';
  openDirection?: 'up' | 'down';
}

export const TimezonePicker: React.FC<TimezonePickerProps> = ({
  timezone,
  onChange,
  align = 'right',
  openDirection = 'up',
}) => {
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [customHours, setCustomHours] = useState<string>(() => {
    const off = getOffsetMinutesForSetting(timezone) / 60;
    return String(off);
  });
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const off = getOffsetMinutesForSetting(timezone) / 60;
    setCustomHours(String(off));
  }, [timezone]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const applyCustomOffset = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(customHours.replace(',', '.'));
    if (!Number.isFinite(num) || num < -12 || num > 14) return;
    const mins = Math.round(num * 60);
    onChange(`OFFSET:${mins}`);
    setOpen(false);
  };

  const liveClock = formatTimeInZone(nowMs, timezone, true);
  const label = getTimezoneDisplayLabel(timezone);

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Edit zona waktu grafik & terminal"
        className="theme-pill inline-flex items-center gap-1.5 px-3 py-1.5 sm:py-1 min-h-[36px] sm:min-h-0 text-xs font-mono-num rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Clock className="w-3.5 h-3.5 text-amber-500" />
        <span>{liveClock}</span>
        <span className="text-[var(--text-secondary)]">({label})</span>
        <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/45 sm:hidden"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            className={`pair-drawer-surface theme-card fixed left-3 right-3 ${
              openDirection === 'up' ? 'bottom-20' : 'top-24'
            } mx-auto w-auto max-w-[330px] sm:mx-0 sm:bottom-auto sm:top-auto sm:absolute ${
              align === 'right' ? 'sm:left-auto sm:right-0' : 'sm:left-0 sm:right-auto'
            } ${
              openDirection === 'up' ? 'sm:bottom-full sm:mb-1.5' : 'sm:top-full sm:mt-1.5'
            } sm:w-72 z-50 rounded-2xl overflow-hidden text-xs shadow-2xl`}
          >
          <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] font-semibold text-[var(--text-primary)]">
            Pilih / Edit Zona Waktu
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {TIMEZONE_PRESETS.map((preset) => {
              const active = timezone === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onChange(preset.id);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 sm:py-2 text-left hover:bg-[var(--bg-pill-hover)] cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-pill)] text-[var(--accent-primary)] font-semibold'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <span className="truncate">{preset.label}</span>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)] ml-2 shrink-0">
                    {formatTimeInZone(nowMs, preset.id, false)}
                  </span>
                </button>
              );
            })}
          </div>

          <form
            onSubmit={applyCustomOffset}
            className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] space-y-1.5"
          >
            <label className="block text-[11px] text-[var(--text-muted)]">
              Edit Offset UTC Kustom (-12 s/d +14 jam)
            </label>
            <div className="flex items-center gap-2">
              <span className="text-[var(--text-secondary)] font-mono">UTC</span>
              <input
                type="number"
                step="0.5"
                min={-12}
                max={14}
                value={customHours}
                onChange={(e) => setCustomHours(e.target.value)}
                className="w-24 px-2 py-1.5 text-xs font-mono-num bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                className="btn-ai-cta flex-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Terapkan
              </button>
            </div>
          </form>
        </div>
        </>
      )}
    </div>
  );
};
