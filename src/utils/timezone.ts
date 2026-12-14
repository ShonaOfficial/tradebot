import { TickMarkType, type Time } from 'lightweight-charts';

export interface TimezonePreset {
  id: string;
  label: string;
  shortLabel: string;
}

export const TIMEZONE_PRESETS: TimezonePreset[] = [
  { id: 'AUTO', label: 'Otomatis (Lokal Browser)', shortLabel: 'Lokal' },
  { id: 'Asia/Jakarta', label: 'UTC+7 · WIB (Jakarta / Bangkok)', shortLabel: 'UTC+7 WIB' },
  { id: 'Asia/Makassar', label: 'UTC+8 · WITA / SGT (Bybit / Singapore)', shortLabel: 'UTC+8' },
  { id: 'Asia/Jayapura', label: 'UTC+9 · WIT / JST (Tokyo)', shortLabel: 'UTC+9' },
  { id: 'UTC', label: 'UTC+0 · UTC (Standar Global)', shortLabel: 'UTC+0' },
  { id: 'Europe/London', label: 'UTC+0/+1 · London (GMT/BST)', shortLabel: 'London' },
  { id: 'America/New_York', label: 'UTC-5/-4 · New York (EST/EDT)', shortLabel: 'New York' },
  { id: 'America/Los_Angeles', label: 'UTC-8/-7 · Los Angeles (PST/PDT)', shortLabel: 'LA' },
];

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function getOffsetMinutesForSetting(tzSetting: string, refMs = Date.now()): number {
  if (tzSetting === 'UTC') return 0;
  if (tzSetting.startsWith('OFFSET:')) {
    const mins = Number(tzSetting.slice(7));
    return Number.isFinite(mins) ? mins : 0;
  }
  if (tzSetting === 'AUTO') {
    return -new Date(refMs).getTimezoneOffset();
  }

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tzSetting,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(refMs));

    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = Number(p.value);
    }
    const hour = map.hour === 24 ? 0 : map.hour;
    const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
    const refSec = Math.floor(refMs / 1000) * 1000;
    return Math.round((asUtc - refSec) / 60000);
  } catch {
    return -new Date(refMs).getTimezoneOffset();
  }
}

export function formatUtcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${pad2(m)}`;
}

export function getTimezoneDisplayLabel(tzSetting: string): string {
  const offset = getOffsetMinutesForSetting(tzSetting);
  const utcTag = formatUtcOffsetLabel(offset);
  if (tzSetting === 'Asia/Jakarta') return `${utcTag} WIB`;
  if (tzSetting === 'Asia/Makassar') return `${utcTag} WITA`;
  if (tzSetting === 'Asia/Jayapura') return `${utcTag} WIT`;
  if (tzSetting === 'AUTO') return `${utcTag} Lokal`;
  return utcTag;
}

export function getWallClockParts(unixMs: number, tzSetting: string) {
  const offsetMin = getOffsetMinutesForSetting(tzSetting, unixMs);
  const shifted = new Date(unixMs + offsetMin * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    offsetMin,
  };
}

export function formatTimeInZone(unixMs: number, tzSetting: string, withSeconds = true): string {
  const p = getWallClockParts(unixMs, tzSetting);
  return withSeconds
    ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`
    : `${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function formatDateTimeInZone(unixMs: number, tzSetting: string): string {
  const p = getWallClockParts(unixMs, tzSetting);
  return `${pad2(p.day)} ${MONTHS_SHORT[p.month]} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

function toUnixSeconds(time: Time): number {
  if (typeof time === 'number') return time;
  if (typeof time === 'string') return Math.floor(Date.parse(time) / 1000);
  return Math.floor(Date.UTC(time.year, time.month - 1, time.day) / 1000);
}

export function formatChartCrosshairTime(time: Time, tzSetting: string): string {
  const sec = toUnixSeconds(time);
  const p = getWallClockParts(sec * 1000, tzSetting);
  return `${pad2(p.day)} ${MONTHS_SHORT[p.month]} '${String(p.year).slice(-2)} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function formatChartTickMark(
  time: Time,
  tickMarkType: TickMarkType,
  tzSetting: string
): string {
  const sec = toUnixSeconds(time);
  const p = getWallClockParts(sec * 1000, tzSetting);
  switch (tickMarkType) {
    case TickMarkType.Year:
      return `${p.year}`;
    case TickMarkType.Month:
      return MONTHS_SHORT[p.month];
    case TickMarkType.DayOfMonth:
      return `${pad2(p.day)} ${MONTHS_SHORT[p.month]}`;
    case TickMarkType.TimeWithSeconds:
      return `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
    case TickMarkType.Time:
    default:
      return `${pad2(p.hour)}:${pad2(p.minute)}`;
  }
}

export function getStartOfDayUnixSecInZone(tzSetting: string, nowMs = Date.now()): number {
  const p = getWallClockParts(nowMs, tzSetting);
  const midnightWallAsUtc = Date.UTC(p.year, p.month, p.day, 0, 0, 0);
  return Math.floor((midnightWallAsUtc - p.offsetMin * 60_000) / 1000);
}
