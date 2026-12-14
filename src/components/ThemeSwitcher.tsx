import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Layers, MoonStar, Sparkles } from 'lucide-react';

export type UiThemeStyle = 'dark-neon' | 'neumorphism' | 'glassmorphism';

interface ThemeSwitcherProps {
  theme: UiThemeStyle;
  onChange: (theme: UiThemeStyle) => void;
}

const THEME_OPTIONS: {
  id: UiThemeStyle;
  label: string;
  desc: string;
  triggerBadgeClass: string;
}[] = [
  {
    id: 'neumorphism',
    label: 'Neumorphism',
    desc: 'Minimalis cerah dengan bayangan lembut',
    triggerBadgeClass: 'bg-rose-500/15 text-rose-500',
  },
  {
    id: 'glassmorphism',
    label: 'Glassmorphism',
    desc: 'Latar blur dengan nuansa pastel',
    triggerBadgeClass: 'bg-indigo-500/15 text-indigo-500',
  },
  {
    id: 'dark-neon',
    label: 'Dark Neon',
    desc: 'Mode gelap dengan aksen neon tajam',
    triggerBadgeClass: 'bg-amber-500/15 text-amber-400',
  },
];

function renderThemeIcon(id: UiThemeStyle, sizeClass = 'w-[22px] h-[22px]') {
  if (id === 'neumorphism') return <Layers className={sizeClass} />;
  if (id === 'glassmorphism') return <Sparkles className={sizeClass} />;
  return <MoonStar className={sizeClass} />;
}

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ theme, onChange }) => {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const activeMeta = THEME_OPTIONS.find((t) => t.id === theme) || THEME_OPTIONS[2];

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Gaya tampilan: ${activeMeta.label}`}
        onClick={() => setOpen((v) => !v)}
        className={`theme-pill theme-trigger-btn ${
          open ? 'is-open' : ''
        } flex items-center justify-center sm:justify-start gap-2 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 sm:min-h-[38px] text-xs sm:text-[13px] font-semibold cursor-pointer select-none whitespace-nowrap shrink-0`}
      >
        <span
          className={`flex items-center justify-center w-6 h-6 rounded-full transition-colors ${activeMeta.triggerBadgeClass}`}
        >
          {renderThemeIcon(activeMeta.id, 'w-3.5 h-3.5')}
        </span>
        <span className="hidden sm:inline tracking-tight">{activeMeta.label}</span>
        <ChevronDown className="hidden sm:block theme-trigger-chevron w-3.5 h-3.5 opacity-75" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/55 sm:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      <div
        role="menu"
        className={`style-popover ${
          open ? 'visible-popover' : 'hidden-popover'
        } fixed left-3 right-3 top-[70px] mx-auto w-auto max-w-[360px] sm:mx-0 sm:left-auto sm:right-0 sm:top-full sm:mt-3 sm:w-[344px] z-50`}
      >
        <div className="px-1 pb-3.5 pt-0.5 flex items-center justify-between border-b border-[var(--border-subtle)] mb-3">
          <span className="text-[14px] font-bold tracking-tight text-[var(--text-primary)]">
            Gaya Tampilan
          </span>
          <span className="text-[12px] font-medium text-[var(--text-muted)]">Pilih Tema UI</span>
        </div>

        <div className="flex flex-col gap-2.5">
          {THEME_OPTIONS.map((opt) => {
            const isSelected = opt.id === theme;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`theme-option-card w-full text-left ${isSelected ? 'is-selected' : ''}`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className={`option-icon-box ${isSelected ? 'is-selected-icon' : ''}`}>
                    {renderThemeIcon(opt.id)}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-[15px] text-[var(--text-primary)] leading-snug">
                      {opt.label}
                    </div>
                    <div className="text-[12.5px] font-normal text-[var(--text-secondary)] mt-0.5 leading-[1.35]">
                      {opt.desc}
                    </div>
                  </div>
                </div>

                <div
                  className={`option-check transition-all duration-200 pl-1 shrink-0 text-[var(--accent-primary)] ${
                    isSelected ? 'opacity-100 scale-100' : 'opacity-0 scale-75'
                  }`}
                >
                  <Check className="w-[18px] h-[18px]" strokeWidth={2.5} />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
