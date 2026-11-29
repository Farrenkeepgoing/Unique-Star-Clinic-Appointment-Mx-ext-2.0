import { Appointment, Patient, Therapist } from '../types';
import {
  formatDateDDMMYYYY,
  formatTimeDisplay,
  timeToMinutes,
  minutesToTime,
  getEffectiveScheduleByDay,
  getClinicCurrentDate,
  getClinicCurrentTime,
} from './slots';
import { getTherapists, markAppointmentsSheetSynced } from './storage';
import { CLINIC_SHEET_CONFIG } from '../config/spreadsheetConfig';

const STORAGE_KEY_SPREADSHEET_ID = 'kuraclinic_google_sheet_id';
const STORAGE_KEY_SPREADSHEET_NAME = 'kuraclinic_google_sheet_name';
const STORAGE_KEY_SELECTED_TAB = 'kuraclinic_google_sheet_tab';

export const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function getShortMonthName(monthNumber: number): string {
  const idx = (monthNumber - 1) % 12;
  return SHORT_MONTH_NAMES[idx >= 0 ? idx : 0] || 'Nov';
}

export function getMonthTabFromDate(isoDate: string): string {
  if (!isoDate) return 'Nov';
  const parts = isoDate.split('-');
  if (parts.length >= 2) {
    const m = parseInt(parts[1], 10);
    return getShortMonthName(m);
  }
  return 'Nov';
}

/**
 * Returns the currently active spreadsheet ID stored from user's pasted link.
 */
export function getStoredSpreadsheetId(): string | null {
  const custom = localStorage.getItem(STORAGE_KEY_SPREADSHEET_ID);
  if (custom && custom.trim()) {
    return custom.trim();
  }
  return null;
}

export function setStoredSpreadsheetId(id: string, name?: string): void {
  localStorage.setItem(STORAGE_KEY_SPREADSHEET_ID, id);
  if (name) {
    localStorage.setItem(STORAGE_KEY_SPREADSHEET_NAME, name);
  }
}

export function getStoredSpreadsheetName(): string {
  const custom = localStorage.getItem(STORAGE_KEY_SPREADSHEET_NAME);
  if (custom && custom.trim()) {
    return custom.trim();
  }
  return 'Mastercopy Schedule';
}

export function getStoredSpreadsheetTab(): string {
  const custom = localStorage.getItem(STORAGE_KEY_SELECTED_TAB);
  if (custom && custom.trim()) {
    return custom.trim();
  }
  return CLINIC_SHEET_CONFIG.defaultTabTitle || 'Nov';
}

export function setStoredSpreadsheetTab(tabTitle: string): void {
  localStorage.setItem(STORAGE_KEY_SELECTED_TAB, tabTitle);
}

export function clearStoredSpreadsheet(): void {
  localStorage.removeItem(STORAGE_KEY_SPREADSHEET_ID);
  localStorage.removeItem(STORAGE_KEY_SPREADSHEET_NAME);
  localStorage.removeItem(STORAGE_KEY_SELECTED_TAB);
}

export interface SpreadsheetTabInfo {
  sheetId: number;
  title: string;
  rowCount?: number;
  columnCount?: number;
  frozenRowCount?: number;
}

export interface SpreadsheetMetadata {
  id: string;
  title: string;
  tabs: string[];
  sheets: SpreadsheetTabInfo[];
}

/**
 * Converts 0-based column index to A1 letter (0 -> A, 1 -> B, 25 -> Z, 26 -> AA)
 */
export function colIndexToA1(colIndex: number): string {
  let letter = '';
  let temp = colIndex;
  while (temp >= 0) {
    letter = String.fromCharCode((temp % 26) + 65) + letter;
    temp = Math.floor(temp / 26) - 1;
  }
  return letter;
}

/**
 * Extracts a spreadsheet ID from a direct URL or ID string
 */
export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return trimmed;
}

/**
 * Standard list of staff names for the timetable columns
 */
export function getStandardStaffList(therapists?: Therapist[]): { id: string; name: string; residentCode: string }[] {
  const list = therapists && therapists.length > 0 ? therapists : getTherapists();
  if (list && list.length > 0) {
    return list.map((t) => ({ id: t.id, name: t.name, residentCode: t.residentCode }));
  }
  return [
    { id: 'th-1', name: 'Dr Tan', residentCode: 'Resident A' },
    { id: 'th-2', name: 'Fiona', residentCode: 'Resident B' },
    { id: 'th-3', name: 'Ms Ooi', residentCode: 'Resident C' },
    { id: 'th-4', name: 'Ms Tan', residentCode: 'Resident D' },
    { id: 'th-5', name: 'Santosh', residentCode: 'Resident E' },
    { id: 'th-6', name: 'Yvonne Lim', residentCode: 'Resident F' },
  ];
}

/**
 * Matches whether a header cell text corresponds to a therapist
 */
function matchesTherapist(headerCell: string, therapist: Therapist): boolean {
  if (!headerCell || !therapist) return false;
  const cleanHeader = headerCell.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanName = therapist.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanResident = (therapist.residentCode || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  if (cleanHeader === cleanName || cleanHeader === cleanResident) return true;

  // Disambiguation between Dr Tan and Ms Tan
  if (cleanName.includes('mstan')) {
    return cleanHeader.includes('mstan') || cleanHeader.includes('residentd');
  }
  if (cleanName.includes('drtan') || cleanName === 'tan') {
    if (cleanHeader.includes('mstan') || cleanHeader.includes('residentd')) return false;
    return cleanHeader.includes('drtan') || cleanHeader === 'tan' || cleanHeader.includes('residenta');
  }

  if (cleanName.includes('fiona')) {
    return cleanHeader.includes('fiona') || cleanHeader.includes('residentb');
  }
  if (cleanName.includes('ooi')) {
    return cleanHeader.includes('ooi') || cleanHeader.includes('residentc');
  }
  if (cleanName.includes('santosh')) {
    return cleanHeader.includes('santosh') || cleanHeader.includes('residente');
  }
  if (cleanName.includes('yvonne') || cleanName.includes('lim')) {
    return cleanHeader.includes('yvonne') || cleanHeader.includes('lim') || cleanHeader.includes('residentf');
  }

  return cleanHeader.includes(cleanName) || cleanName.includes(cleanHeader);
}

/**
 * Evaluates whether a therapist is resting during a specific time on a given day of the week.
 * Follows clinic shifts and rest/lunch hour rules:
 * - Monday (dayOfWeek === 1): Clinic closed -> Rest
 * - Days therapist is not scheduled -> Rest
 * - Time before start or after end -> Rest
 * - Time during therapist lunch break -> Rest
 */
export function isTherapistRestingAt(
  therapist: Therapist,
  dayOfWeek: number, // 0 = Sun, 1 = Mon, 2 = Tue, 3 = Wed, 4 = Thu, 5 = Fri, 6 = Sat
  timeMinutes: number, // minutes from midnight (e.g. 540 for 09:00)
  dateIso?: string
): boolean {
  if (dayOfWeek === 1) return true; // Monday closed

  const effectiveMap = dateIso
    ? getEffectiveScheduleByDay(therapist, dateIso, minutesToTime(timeMinutes))
    : therapist?.scheduleByDay;
  const schedule = effectiveMap?.[dayOfWeek];
  if (!schedule) return true; // Not working on this day

  const startMin = timeToMinutes(schedule.start);
  const endMin = timeToMinutes(schedule.end);

  if (timeMinutes < startMin || timeMinutes >= endMin) {
    return true; // Outside scheduled shift
  }

  if (schedule.lunchStart && schedule.lunchEnd) {
    const lunchStartMin = timeToMinutes(schedule.lunchStart);
    const lunchEndMin = timeToMinutes(schedule.lunchEnd);
    if (timeMinutes >= lunchStartMin && timeMinutes < lunchEndMin) {
      return true; // Rest / lunch break
    }
  }

  return false;
}

/**
 * Computes daily slots for a date:
 * - Default hourly from 9:00 AM to 9:00 PM
 * - If any appointment on this date starts on half-hour (e.g. XX:30), inserts line between hours
 */
export function getDailyTimeSlotsForDate(
  dateIso: string,
  appointmentsOnDate: Appointment[] = []
): { time24: string; display12: string; isHalfHour: boolean }[] {
  const hourlyMinutes: number[] = [];
  for (let h = 9; h <= 21; h++) {
    hourlyMinutes.push(h * 60);
  }

  const halfHourMinutes = new Set<number>();
  for (const apt of appointmentsOnDate) {
    if (apt.date === dateIso && apt.status !== 'cancelled') {
      const min = timeToMinutes(apt.startTime);
      if (min % 60 !== 0) {
        halfHourMinutes.add(min);
      }
    }
  }

  const combinedMinutes = Array.from(new Set([...hourlyMinutes, ...Array.from(halfHourMinutes)])).sort(
    (a, b) => a - b
  );

  return combinedMinutes.map((m) => {
    const time24 = minutesToTime(m);
    const isHalfHour = m % 60 !== 0;
    return {
      time24,
      display12: formatTimeDisplay(time24),
      isHalfHour,
    };
  });
}

/**
 * Matches a cell against an appointment date (supports DD/MM/YYYY (Day), DD/MM/YYYY, DD/MM/YY, YYYY-MM-DD)
 */
function matchesDate(cellValue: string, isoDate: string): boolean {
  if (!cellValue || !isoDate) return false;
  const cleanCell = cellValue.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const [y, m, d] = isoDate.split('-');
  const shortY = y.slice(2); // "26"

  const ddmmyyyy = `${d}${m}${y}`; // "11112026"
  const ddmmyy = `${d}${m}${shortY}`; // "111126"
  const yyyymmdd = `${y}${m}${d}`; // "20261111"
  const ddmm = `${d}${m}`; // "1111"

  const dNum = String(parseInt(d, 10));
  const mNum = String(parseInt(m, 10));
  const dmyyyy = `${dNum}${mNum}${y}`;
  const dmyy = `${dNum}${mNum}${shortY}`;
  const dm = `${dNum}${mNum}`;

  if (
    cleanCell === ddmmyyyy ||
    cleanCell === ddmmyy ||
    cleanCell === yyyymmdd ||
    cleanCell === dmyyyy ||
    cleanCell === dmyy ||
    cleanCell === ddmm ||
    cleanCell === dm
  ) {
    return true;
  }

  if (cleanCell.includes(ddmmyyyy) || cleanCell.includes(ddmmyy) || cleanCell.includes(yyyymmdd)) {
    return true;
  }

  return false;
}

/**
 * Matches whether a cell text corresponds to an appointment time
 * Supports "10:00 AM", "10.00am", "10:00", "10.30am", "10:30"
 */
function matchesTime(cellValue: string, time24: string): boolean {
  if (!cellValue || !time24) return false;
  const parsedCell = parseSheetTimeTo24(cellValue);
  const parsedTarget = parseSheetTimeTo24(time24);
  if (parsedCell && parsedTarget) {
    return parsedCell === parsedTarget;
  }

  const cleanCell = cellValue.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const clean24 = time24.replace(/[^a-z0-9]/g, '');
  return cleanCell === clean24;
}

const SHEETS_READ_CACHE_TTL_MS = 20_000;

const metadataCache = new Map<string, { data: SpreadsheetMetadata; expiresAt: number }>();
const metadataInFlight = new Map<string, Promise<SpreadsheetMetadata>>();
const valuesCache = new Map<string, { data: string[][]; expiresAt: number }>();
const valuesInFlight = new Map<string, Promise<string[][]>>();

/**
 * Clears cached Google Sheets reads after any mutation so subsequent reads stay accurate.
 */
export function invalidateSheetsCache(spreadsheetId?: string, tabTitle?: string): void {
  if (!spreadsheetId) {
    metadataCache.clear();
    metadataInFlight.clear();
    valuesCache.clear();
    valuesInFlight.clear();
    return;
  }
  const cleanId = extractSpreadsheetId(spreadsheetId);
  if (!tabTitle) {
    metadataCache.delete(cleanId);
    metadataInFlight.delete(cleanId);
    for (const key of Array.from(valuesCache.keys())) {
      if (key.startsWith(`${cleanId}::`)) valuesCache.delete(key);
    }
    for (const key of Array.from(valuesInFlight.keys())) {
      if (key.startsWith(`${cleanId}::`)) valuesInFlight.delete(key);
    }
    return;
  }
  const tabLower = tabTitle.trim().toLowerCase();
  for (const key of Array.from(valuesCache.keys())) {
    if (key.startsWith(`${cleanId}::${tabLower}::`)) valuesCache.delete(key);
  }
  for (const key of Array.from(valuesInFlight.keys())) {
    if (key.startsWith(`${cleanId}::${tabLower}::`)) valuesInFlight.delete(key);
  }
}

/**
 * Exponential backoff wrapper for Google Sheets API calls (handles HTTP 429 & 503 bursts).
 */
async function sheetsFetchWithRetry(
  url: string,
  init?: RequestInit,
  maxRetries = 3
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(url, init);
    if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
      const retryAfterRaw = res.headers.get('Retry-After');
      const retryAfterSec = retryAfterRaw ? parseFloat(retryAfterRaw) : NaN;
      const baseDelayMs =
        !Number.isNaN(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 10_000)
          : 1000 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      attempt++;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs));
      continue;
    }
    return res;
  }
}

/**
 * Fetches spreadsheet metadata (title and sheet tabs with numeric sheetIds), cached for 20s with deduplication.
 */
export async function fetchSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string,
  forceRefresh = false
): Promise<SpreadsheetMetadata> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const now = Date.now();

  if (!forceRefresh) {
    const cached = metadataCache.get(cleanId);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
    const pending = metadataInFlight.get(cleanId);
    if (pending) {
      return pending;
    }
  }

  const requestPromise = (async () => {
    const res = await sheetsFetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${cleanId}?fields=properties.title,sheets.properties(sheetId,title,gridProperties)`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Could not access the specified Google Sheet. Please verify the URL or ID.');
    }

    const data = await res.json();
    const sheets: SpreadsheetTabInfo[] = (data.sheets || [])
      .map((s: any) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title ?? '',
        rowCount: s.properties?.gridProperties?.rowCount,
        columnCount: s.properties?.gridProperties?.columnCount,
        frozenRowCount: s.properties?.gridProperties?.frozenRowCount,
      }))
      .filter((s: SpreadsheetTabInfo) => Boolean(s.title));

    const tabs = sheets.map((s) => s.title);
    const metadata: SpreadsheetMetadata = {
      id: cleanId,
      title: data.properties?.title || 'Google Sheet',
      tabs,
      sheets,
    };
    metadataCache.set(cleanId, { data: metadata, expiresAt: Date.now() + SHEETS_READ_CACHE_TTL_MS });
    return metadata;
  })();

  metadataInFlight.set(cleanId, requestPromise);
  try {
    return await requestPromise;
  } finally {
    metadataInFlight.delete(cleanId);
  }
}

/**
 * Ensures a 3-letter month tab exists in the Google Sheet (e.g. "Nov", "Dec", "Jan").
 * If missing, automatically creates it via batchUpdate.
 */
export async function ensureMonthTabExists(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string
): Promise<{ sheetId: number; title: string }> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const metadata = await fetchSpreadsheetMetadata(accessToken, cleanId);

  const existing = (metadata.sheets || []).find(
    (s) => s.title.toLowerCase() === tabTitle.toLowerCase()
  );
  if (existing) {
    return { sheetId: existing.sheetId, title: existing.title };
  }

  // Create new tab with standard dimensions
  const res = await sheetsFetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${cleanId}:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        {
          addSheet: {
            properties: {
              title: tabTitle,
              gridProperties: {
                rowCount: 500,
                columnCount: 12,
                frozenRowCount: 1,
              },
            },
          },
        },
      ],
    }),
  });

  invalidateSheetsCache(cleanId);

  if (!res.ok) {
    const refreshed = await fetchSpreadsheetMetadata(accessToken, cleanId, true);
    const found = (refreshed.sheets || []).find(
      (s) => s.title.toLowerCase() === tabTitle.toLowerCase()
    );
    if (found) {
      return { sheetId: found.sheetId, title: found.title };
    }
    return {
      sheetId: refreshed.sheets[0]?.sheetId || 0,
      title: refreshed.sheets[0]?.title || tabTitle,
    };
  }

  const data = await res.json();
  const reply = data.replies?.[0]?.addSheet;
  const newSheetId = reply?.properties?.sheetId ?? 0;
  return { sheetId: newSheetId, title: tabTitle };
}

/**
 * Helper to parse CSV output from public Google Sheets
 */
function parseCsvToRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let insideQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentCell += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === ',' && !insideQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += char;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Resolves the primary sheet tab name to interact with
 */
async function resolveTargetTabName(
  accessToken: string | null,
  spreadsheetId: string,
  dateIsoOrMonth?: string | number
): Promise<string> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const preferredMonthTab = dateIsoOrMonth
    ? typeof dateIsoOrMonth === 'number'
      ? getShortMonthName(dateIsoOrMonth)
      : getMonthTabFromDate(dateIsoOrMonth)
    : null;

  if (accessToken) {
    try {
      const meta = await fetchSpreadsheetMetadata(accessToken, cleanId);
      if (preferredMonthTab) {
        const found = meta.tabs.find((t) => t.toLowerCase() === preferredMonthTab.toLowerCase());
        if (found) return found;
      }
      const stored = getStoredSpreadsheetTab();
      if (stored && meta.tabs.some((t) => t.toLowerCase() === stored.toLowerCase())) {
        return stored;
      }
      // Look for any 3-letter month tab
      const monthTab = meta.tabs.find((t) =>
        SHORT_MONTH_NAMES.some((m) => m.toLowerCase() === t.toLowerCase())
      );
      if (monthTab) return monthTab;

      return meta.tabs[0] || preferredMonthTab || 'Nov';
    } catch {
      // ignore
    }
  }

  return preferredMonthTab || getStoredSpreadsheetTab() || 'Nov';
}

/**
 * Fetches all values in the sheet (supports both authenticated API & public CSV reading),
 * cached for 20s with in-flight deduplication to minimize Google Sheets read quota usage.
 */
async function fetchSheetValues(
  accessToken: string | null,
  spreadsheetId: string,
  tabTitle: string,
  forceRefresh = false
): Promise<string[][]> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const targetTab = tabTitle || CLINIC_SHEET_CONFIG.defaultTabTitle || 'Nov';
  const cacheKey = `${cleanId}::${targetTab.trim().toLowerCase()}::${accessToken ? 'auth' : 'csv'}`;
  const now = Date.now();

  if (!forceRefresh) {
    const cached = valuesCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
    const pending = valuesInFlight.get(cacheKey);
    if (pending) {
      return pending;
    }
  }

  const requestPromise = (async (): Promise<string[][]> => {
    // 1. Try authenticated Google Sheets v4 API if access token is provided
    if (accessToken) {
      try {
        const range = `'${targetTab}'!A1:ZZ1000`;
        const url = `https://sheets.googleapis.com/v4/spreadsheets/${cleanId}/values/${encodeURIComponent(range)}`;
        const res = await sheetsFetchWithRetry(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (res.ok) {
          const data = await res.json();
          if (data.values && Array.isArray(data.values)) {
            valuesCache.set(cacheKey, {
              data: data.values,
              expiresAt: Date.now() + SHEETS_READ_CACHE_TTL_MS,
            });
            return data.values;
          }
        }
      } catch (err) {
        console.warn('Authenticated sheet fetch failed, falling back to CSV query:', err);
      }
    }

    // 2. Fallback: Public Google Sheet CSV query endpoint
    try {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${cleanId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(
        targetTab
      )}`;
      const res = await sheetsFetchWithRetry(csvUrl);
      if (res.ok) {
        const csvText = await res.text();
        const parsed = parseCsvToRows(csvText);
        if (parsed && parsed.length > 0) {
          valuesCache.set(cacheKey, {
            data: parsed,
            expiresAt: Date.now() + SHEETS_READ_CACHE_TTL_MS,
          });
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Public CSV sheet query failed:', err);
    }

    return [];
  })();

  valuesInFlight.set(cacheKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    valuesInFlight.delete(cacheKey);
  }
}

/**
 * Writes data into Google Sheets using exact computed bounding box
 */
async function writeRawRange(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  startA1: string,
  values: (string | number)[][]
): Promise<void> {
  if (!values || values.length === 0) return;

  const numRows = values.length;
  const numCols = Math.max(...values.map((r) => r.length), 1);

  let range = `'${tabTitle}'!${startA1}`;
  if (!startA1.includes(':')) {
    const match = startA1.match(/([A-Za-z]+)(\d+)/);
    if (match) {
      const startColLetters = match[1].toUpperCase();
      const startRowNum = parseInt(match[2], 10);

      let startColIdx = 0;
      for (let i = 0; i < startColLetters.length; i++) {
        startColIdx = startColIdx * 26 + (startColLetters.charCodeAt(i) - 64);
      }
      startColIdx -= 1;

      const endColLetters = colIndexToA1(startColIdx + numCols - 1);
      const endRowNum = startRowNum + numRows - 1;
      range = `'${tabTitle}'!${startColLetters}${startRowNum}:${endColLetters}${endRowNum}`;
    }
  }

  const cleanId = extractSpreadsheetId(spreadsheetId);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${cleanId}/values/${encodeURIComponent(
    range
  )}?valueInputOption=RAW`;

  const res = await sheetsFetchWithRetry(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      range,
      majorDimension: 'ROWS',
      values,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to write cell to Google Sheet (${res.status} ${res.statusText})`);
  }

  invalidateSheetsCache(cleanId, tabTitle);
}

/**
 * Clears values in a sheet tab before rewriting a full month grid
 */
async function clearSheetTab(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string
): Promise<void> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const range = `'${tabTitle}'!A1:ZZ1000`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${cleanId}/values/${encodeURIComponent(
    range
  )}:clear`;
  await sheetsFetchWithRetry(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  }).catch(() => {});

  invalidateSheetsCache(cleanId, tabTitle);
}

/**
 * Parses diverse date formats found in Google Sheets into ISO "YYYY-MM-DD"
 * Handles labels like "(Sun)", "(Tue)", etc.
 */
export function parseSheetDateToIso(dateStr: string, fallbackYear = 2026, fallbackMonth = 11): string | null {
  if (!dateStr) return null;
  const cleaned = dateStr.replace(/\([A-Za-z]+\)/g, '').trim();

  // Format 1: DD/MM/YYYY or DD/MM/YY
  if (cleaned.includes('/')) {
    const parts = cleaned.split('/');
    if (parts.length === 3) {
      const d = parts[0].padStart(2, '0');
      const m = parts[1].padStart(2, '0');
      const yPart = parts[2].replace(/[^\d]/g, '');
      const y = yPart.length === 2 ? `20${yPart}` : yPart;
      return `${y}-${m}-${d}`;
    } else if (parts.length === 2) {
      const d = parts[0].padStart(2, '0');
      const m = parts[1].padStart(2, '0');
      return `${fallbackYear}-${m}-${d}`;
    }
  }

  // Format 2: YYYY-MM-DD
  if (cleaned.includes('-')) {
    const parts = cleaned.split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    }
  }

  // Format 3: Ordinal day e.g. "1st", "2nd", "31st"
  const ordinalMatch = cleaned.match(/^(\d{1,2})(?:st|nd|rd|th)?$/i);
  if (ordinalMatch) {
    const d = ordinalMatch[1].padStart(2, '0');
    const m = String(fallbackMonth).padStart(2, '0');
    return `${fallbackYear}-${m}-${d}`;
  }

  return null;
}

/**
 * Parses diverse time formats found in Google Sheets into "HH:MM" 24-hour format
 * Handles colons and dots e.g. "10.30am", "10:30 AM", "09.30pm"
 */
export function parseSheetTimeTo24(timeStr: string): string | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();

  // Format 1: "09:00 AM", "9:00am", "1:00:00 PM", "09.30 PM", "9.30", "10.30am"
  const match = trimmed.match(/(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*(am|pm)?/i);
  if (match) {
    let h = parseInt(match[1], 10);
    const m = match[2];
    const ampm = match[3]?.toLowerCase();

    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;

    return `${String(h).padStart(2, '0')}:${m}`;
  }

  // Format 2: "9am", "9pm", "10am"
  const simpleMatch = trimmed.match(/(\d{1,2})\s*(am|pm)/i);
  if (simpleMatch) {
    let h = parseInt(simpleMatch[1], 10);
    const ampm = simpleMatch[2].toLowerCase();
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:00`;
  }

  return null;
}

export interface TimetableGenerationResult {
  rows: (string | number)[][];
  merges: { startRow: number; endRow: number; startCol: number; endCol: number }[];
  restBlocks: { startRow: number; endRow: number; startCol: number; endCol: number }[];
  bookedCells: { row: number; col: number; patientName: string }[];
  numCols: number;
}

/**
 * Generates month timetable data with exact user specifications:
 * 1. Merges same date in Column A with day of week: "DD/MM/YYYY (Day)" e.g. "01/11/2026 (Sun)".
 * 2. Auto omits Mondays (closed).
 * 3. Default hourly slots 9:00 AM – 9:00 PM; adds half-hour lines (XX.30am/pm) if session exists.
 * 4. Fills dark grey and merges contiguous rest hour blocks per staff shift.
 * 5. Places patient name in booked slots.
 */
export function generateMonthTimetableData(
  year: number,
  month: number, // 1 - 12
  staffTherapists: Therapist[],
  appointments: Appointment[] = [],
  patients: Patient[] = []
): TimetableGenerationResult {
  const patientMap = new Map(patients.map((p) => [p.id, p]));
  const staffList = getStandardStaffList(staffTherapists);
  const headers = ['Date (DD/MM/YYYY)', 'Time', ...staffList.map((s) => s.name)];

  const rows: (string | number)[][] = [headers];
  const merges: { startRow: number; endRow: number; startCol: number; endCol: number }[] = [];
  const restBlocks: { startRow: number; endRow: number; startCol: number; endCol: number }[] = [];
  const bookedCells: { row: number; col: number; patientName: string }[] = [];
  const restGrid: boolean[][] = [new Array(staffList.length).fill(false)];

  let currentRowIndex = 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  const mStr = String(month).padStart(2, '0');
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(year, month - 1, d);
    const dayOfWeek = dateObj.getDay();

    // Auto omit Monday as not operating
    if (dayOfWeek === 1) {
      continue;
    }

    const dayAbbr = DAY_NAMES[dayOfWeek];
    const dStr = String(d).padStart(2, '0');
    const dateIso = `${year}-${mStr}-${dStr}`;
    const dateLabel = `${dStr}/${mStr}/${year} (${dayAbbr})`;

    const dayApts = appointments.filter((a) => a.date === dateIso && a.status !== 'cancelled');
    const daySlots = getDailyTimeSlotsForDate(dateIso, dayApts);

    const dayStartRow = currentRowIndex;

    for (let sIdx = 0; sIdx < daySlots.length; sIdx++) {
      const slot = daySlots[sIdx];
      const isFirstSlotOfDay = sIdx === 0;

      // In Google Sheet, merge same date in Column A (first row has dateLabel, subsequent rows have "")
      const dateCell = isFirstSlotOfDay ? dateLabel : '';
      const timeCell = slot.display12;

      const row: (string | number)[] = [dateCell, timeCell];
      const rowRestFlags: boolean[] = [];

      for (let st = 0; st < staffList.length; st++) {
        const staff = staffList[st];
        const therapistObj = staffTherapists.find((t) => t.id === staff.id) || (staff as any);

        // Check if there is an appointment for this staff in this slot
        const apt = dayApts.find(
          (a) =>
            a.therapistId === staff.id &&
            matchesTime(a.startTime, slot.time24) &&
            (a.status !== 'pending_approval' || a.adminApproved)
        );

        if (apt) {
          const pName = patientMap.get(apt.patientId)?.fullName?.trim() || 'Patient';
          row.push(pName);
          rowRestFlags.push(false);
          bookedCells.push({ row: currentRowIndex, col: 2 + st, patientName: pName });
        } else {
          // Rest hours are filled dark grey without writing "Rest" text
          const isRest = isTherapistRestingAt(therapistObj, dayOfWeek, timeToMinutes(slot.time24), dateIso);
          row.push('');
          rowRestFlags.push(isRest);
        }
      }

      rows.push(row);
      restGrid.push(rowRestFlags);
      currentRowIndex++;
    }

    const dayEndRow = currentRowIndex;

    // Merge date column (Column A / Col 0) for this day
    if (dayEndRow - dayStartRow > 1) {
      merges.push({ startRow: dayStartRow, endRow: dayEndRow, startCol: 0, endCol: 1 });
    }

    // Identify and merge contiguous rest hour blocks for each staff column
    for (let st = 0; st < staffList.length; st++) {
      const colIdx = 2 + st;
      let inRestBlock = false;
      let blockStart = -1;

      for (let r = dayStartRow; r < dayEndRow; r++) {
        const isRestCell = restGrid[r]?.[st] === true;
        if (isRestCell) {
          if (!inRestBlock) {
            inRestBlock = true;
            blockStart = r;
          }
        } else {
          if (inRestBlock) {
            inRestBlock = false;
            const blockEnd = r;
            if (blockEnd - blockStart > 1) {
              merges.push({ startRow: blockStart, endRow: blockEnd, startCol: colIdx, endCol: colIdx + 1 });
            }
            restBlocks.push({ startRow: blockStart, endRow: blockEnd, startCol: colIdx, endCol: colIdx + 1 });
          }
        }
      }

      if (inRestBlock) {
        const blockEnd = dayEndRow;
        if (blockEnd - blockStart > 1) {
          merges.push({ startRow: blockStart, endRow: blockEnd, startCol: colIdx, endCol: colIdx + 1 });
        }
        restBlocks.push({ startRow: blockStart, endRow: blockEnd, startCol: colIdx, endCol: colIdx + 1 });
      }
    }
  }

  return {
    rows,
    merges,
    restBlocks,
    bookedCells,
    numCols: headers.length,
  };
}

/**
 * Backward compatibility wrapper for generateMonthlyTimetableGrid
 */
export function generateMonthlyTimetableGrid(
  year: number,
  month: number,
  staffList: { id: string; name: string }[],
  appointmentsMap?: Map<string, string>,
  includeHeader: boolean = true
): string[][] {
  const therapists = getTherapists();
  const res = generateMonthTimetableData(year, month, therapists, [], []);
  const rawRows = res.rows as string[][];
  return includeHeader ? rawRows : rawRows.slice(1);
}

/**
 * Guarantees a Google Sheet tab has sufficient rows/columns and row 1 frozen
 * BEFORE clearing, writing ranges, or applying merges/formatting.
 */
async function ensureSheetGridCapacity(
  accessToken: string,
  spreadsheetId: string,
  numericSheetId: number,
  totalRows: number,
  numCols: number
): Promise<void> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const targetRowCount = Math.max(totalRows + 50, 500);
  const targetColCount = Math.max(numCols, 12);

  // Skip extra batchUpdate write if cached metadata already shows sufficient grid size
  const cachedMeta = metadataCache.get(cleanId)?.data;
  const cachedSheet = cachedMeta?.sheets.find((s) => s.sheetId === numericSheetId);
  if (
    cachedSheet &&
    typeof cachedSheet.rowCount === 'number' &&
    typeof cachedSheet.columnCount === 'number' &&
    cachedSheet.rowCount >= targetRowCount &&
    cachedSheet.columnCount >= targetColCount &&
    (cachedSheet.frozenRowCount ?? 0) >= 1
  ) {
    return;
  }

  const res = await sheetsFetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${cleanId}:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId: numericSheetId,
              gridProperties: {
                rowCount: targetRowCount,
                columnCount: targetColCount,
                frozenRowCount: 1,
              },
            },
            fields: 'gridProperties(rowCount,columnCount,frozenRowCount)',
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || 'Failed to resize Google Sheet grid dimensions');
  }
  metadataCache.delete(cleanId);
}

/**
 * Applies Google Sheets API batchUpdate styling and cell merges:
 * - Unmerges old cells
 * - Merges Date column A for each day
 * - Merges Staff Rest Hour blocks and fills them dark grey (#475569)
 * - Highlights Booked Patients in soft emerald (#d1fae5)
 * - Formats Headers with clinic teal (#0f766e) and freezes row 1
 */
export async function applySheetFormattingAndMerges(
  accessToken: string,
  spreadsheetId: string,
  numericSheetId: number,
  merges: { startRow: number; endRow: number; startCol: number; endCol: number }[],
  restBlocks: { startRow: number; endRow: number; startCol: number; endCol: number }[],
  bookedCells: { row: number; col: number; patientName: string }[],
  totalRows: number,
  numCols: number
): Promise<void> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const targetRowCount = Math.max(totalRows + 50, 500);
  const targetColCount = Math.max(numCols, 12);
  const requests: any[] = [];

  // 0. Guarantee sheet grid dimensions & frozen header BEFORE any repeatCell / mergeCells
  // so batchUpdate chunks never fail with "exceeds grid limits"
  requests.push({
    updateSheetProperties: {
      properties: {
        sheetId: numericSheetId,
        gridProperties: {
          rowCount: targetRowCount,
          columnCount: targetColCount,
          frozenRowCount: 1,
        },
      },
      fields: 'gridProperties(rowCount,columnCount,frozenRowCount)',
    },
  });

  // 1. Unmerge previous cells so new merges don't collide
  requests.push({
    unmergeCells: {
      range: {
        sheetId: numericSheetId,
      },
    },
  });

  // 1b. Reset ALL staff timetable cells to clean white background & standard text
  // so stale grey backgrounds from previous syncs/row shifts are completely cleared
  if (numCols > 2) {
    requests.push({
      repeatCell: {
        range: {
          sheetId: numericSheetId,
          startRowIndex: 1,
          endRowIndex: targetRowCount,
          startColumnIndex: 2,
          endColumnIndex: numCols,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 1, green: 1, blue: 1 },
            textFormat: { foregroundColor: { red: 0.06, green: 0.09, blue: 0.16 }, bold: false, fontSize: 10 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });
  }

  // 2. Add merge requests for Date column and Staff Rest Hour blocks
  for (const m of merges) {
    if (m.endRow - m.startRow > 1) {
      requests.push({
        mergeCells: {
          range: {
            sheetId: numericSheetId,
            startRowIndex: m.startRow,
            endRowIndex: m.endRow,
            startColumnIndex: m.startCol,
            endColumnIndex: m.endCol,
          },
          mergeType: 'MERGE_ALL',
        },
      });
    }
  }

  // 3. Header formatting (Row 0): Dark clinic teal, white text, bold, middle
  requests.push({
    repeatCell: {
      range: {
        sheetId: numericSheetId,
        startRowIndex: 0,
        endRowIndex: 1,
        startColumnIndex: 0,
        endColumnIndex: numCols,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.06, green: 0.44, blue: 0.42 }, // #0f766e
          textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
          horizontalAlignment: 'CENTER',
          verticalAlignment: 'MIDDLE',
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
    },
  });

  // 4. Column A (Date): Light background, bold text, centered, middle-aligned, clean border
  requests.push({
    repeatCell: {
      range: {
        sheetId: numericSheetId,
        startRowIndex: 1,
        endRowIndex: totalRows,
        startColumnIndex: 0,
        endColumnIndex: 1,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.95, green: 0.96, blue: 0.98 },
          textFormat: { foregroundColor: { red: 0.1, green: 0.15, blue: 0.22 }, bold: true, fontSize: 10 },
          horizontalAlignment: 'CENTER',
          verticalAlignment: 'MIDDLE',
          borders: {
            top: { style: 'SOLID', color: { red: 0.8, green: 0.84, blue: 0.88 } },
            bottom: { style: 'SOLID', color: { red: 0.8, green: 0.84, blue: 0.88 } },
            right: { style: 'SOLID', color: { red: 0.8, green: 0.84, blue: 0.88 } },
          },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,borders)',
    },
  });

  // 5. Column B (Time): Clean font, centered, middle-aligned
  requests.push({
    repeatCell: {
      range: {
        sheetId: numericSheetId,
        startRowIndex: 1,
        endRowIndex: totalRows,
        startColumnIndex: 1,
        endColumnIndex: 2,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.98, green: 0.98, blue: 0.99 },
          textFormat: { foregroundColor: { red: 0.25, green: 0.3, blue: 0.38 }, bold: true, fontSize: 9 },
          horizontalAlignment: 'CENTER',
          verticalAlignment: 'MIDDLE',
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
    },
  });

  // 6. Rest Blocks: Fill dark grey (#475569) with no text
  for (const r of restBlocks) {
    requests.push({
      repeatCell: {
        range: {
          sheetId: numericSheetId,
          startRowIndex: r.startRow,
          endRowIndex: r.endRow,
          startColumnIndex: r.startCol,
          endColumnIndex: r.endCol,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.28, green: 0.33, blue: 0.41 }, // #475569 dark grey
            textFormat: { foregroundColor: { red: 0.92, green: 0.94, blue: 0.96 }, bold: true, fontSize: 9 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });
  }

  // 7. Booked Appointments: Soft emerald highlight
  for (const b of bookedCells) {
    requests.push({
      repeatCell: {
        range: {
          sheetId: numericSheetId,
          startRowIndex: b.row,
          endRowIndex: b.row + 1,
          startColumnIndex: b.col,
          endColumnIndex: b.col + 1,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.82, green: 0.98, blue: 0.9 }, // soft emerald
            textFormat: { foregroundColor: { red: 0.02, green: 0.35, blue: 0.25 }, bold: true, fontSize: 10 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });
  }

  // 8. Column widths so Date (Day), Time, and Practitioner columns never truncate
  requests.push(
    {
      updateDimensionProperties: {
        range: { sheetId: numericSheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 },
        properties: { pixelSize: 165 },
        fields: 'pixelSize',
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId: numericSheetId, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 },
        properties: { pixelSize: 95 },
        fields: 'pixelSize',
      },
    }
  );
  if (numCols > 2) {
    requests.push({
      updateDimensionProperties: {
        range: { sheetId: numericSheetId, dimension: 'COLUMNS', startIndex: 2, endIndex: numCols },
        properties: { pixelSize: 135 },
        fields: 'pixelSize',
      },
    });
  }

  // Execute in consolidated batches of up to 500 requests (1 API quota unit per batch)
  const CHUNK_SIZE = 500;
  for (let i = 0; i < requests.length; i += CHUNK_SIZE) {
    const chunk = requests.slice(i, i + CHUNK_SIZE);
    const res = await sheetsFetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${cleanId}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests: chunk }),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      console.warn('Batch update formatting warning:', errJson);
      throw new Error(errJson?.error?.message || 'Failed to apply Google Sheet layout formatting');
    }
  }
  invalidateSheetsCache(cleanId);
}

/**
 * Creates target tabs for upcoming months (e.g. Nov, Dec, Jan) with full clinic operation timetable:
 * - Date (DD/MM/YYYY (Day)) and Time (9:00 AM - 9:00 PM) on left (Mondays omitted)
 * - Practitioners on top with dark grey rest hour blocks and any existing bookings for that month
 */
export async function createUpcomingMonthTabs(
  accessToken: string,
  spreadsheetId: string,
  year = 2026,
  months = [11, 12, 1],
  appointments: Appointment[] = [],
  patients: Patient[] = []
): Promise<string[]> {
  const staffTherapists = getTherapists();
  const createdTabs: string[] = [];

  for (const m of months) {
    const tabName = getShortMonthName(m);
    const yr = m === 1 && year === 2026 ? 2027 : year;
    const prefix = `${yr}-${String(m).padStart(2, '0')}`;
    const monthApts = appointments.filter(
      (a) =>
        a.date.startsWith(prefix) &&
        a.status !== 'cancelled' &&
        (a.status !== 'pending_approval' || a.adminApproved)
    );

    const tabInfo = await ensureMonthTabExists(accessToken, spreadsheetId, tabName);
    const resolvedTabTitle = tabInfo.title;

    const timetable = generateMonthTimetableData(yr, m, staffTherapists, monthApts, patients);
    await ensureSheetGridCapacity(
      accessToken,
      spreadsheetId,
      tabInfo.sheetId,
      timetable.rows.length,
      timetable.numCols
    );
    await clearSheetTab(accessToken, spreadsheetId, resolvedTabTitle);
    await writeRawRange(accessToken, spreadsheetId, resolvedTabTitle, 'A1', timetable.rows);
    await applySheetFormattingAndMerges(
      accessToken,
      spreadsheetId,
      tabInfo.sheetId,
      timetable.merges,
      timetable.restBlocks,
      timetable.bookedCells,
      timetable.rows.length,
      timetable.numCols
    );
    if (monthApts.length > 0) {
      markAppointmentsSheetSynced(monthApts.map((a) => a.id));
    }
    createdTabs.push(resolvedTabTitle);
  }

  return createdTabs;
}

/**
 * Recomputes merges, grey rest blocks, and emerald booked cells directly from an existing sheet grid
 * while stripping any legacy "Rest" text so grey shading alone indicates unavailable hours.
 */
function computeFormattingFromGrid(
  gridValues: string[][],
  allTherapists: Therapist[],
  fallbackYear: number,
  fallbackMonth: number
): {
  cleanedGrid: string[][];
  hadLegacyRestText: boolean;
  merges: { startRow: number; endRow: number; startCol: number; endCol: number }[];
  restBlocks: { startRow: number; endRow: number; startCol: number; endCol: number }[];
  bookedCells: { row: number; col: number; patientName: string }[];
  numCols: number;
} {
  const headerRow = gridValues[0] || ['Date (DD/MM/YYYY)', 'Time'];
  const numCols = Math.max(...gridValues.map((r) => r.length), headerRow.length, 2);

  const colToTherapist = new Map<number, Therapist>();
  for (let c = 2; c < numCols; c++) {
    const matched = allTherapists.find((t) => matchesTherapist(headerRow[c] || '', t));
    if (matched) colToTherapist.set(c, matched);
  }

  let hadLegacyRestText = false;
  const headerPadded = [...headerRow];
  while (headerPadded.length < numCols) headerPadded.push('');

  const cleanedGrid: string[][] = [headerPadded];
  let scanDateIso: string | null = null;
  let daySeenTimes = new Map<string, number>();

  for (let rIdx = 1; rIdx < gridValues.length; rIdx++) {
    const padded = [...(gridValues[rIdx] || [])];
    while (padded.length < numCols) padded.push('');

    for (let c = 2; c < numCols; c++) {
      if ((padded[c] || '').trim().toLowerCase() === 'rest') {
        padded[c] = '';
        hadLegacyRestText = true;
      } else {
        padded[c] = (padded[c] || '').trim();
      }
    }

    const rawDate = (padded[0] || '').trim();
    if (rawDate) {
      scanDateIso = parseSheetDateToIso(rawDate, fallbackYear, fallbackMonth) || rawDate;
      daySeenTimes = new Map<string, number>();
    }

    const rawTime = (padded[1] || '').trim();
    const time24 = parseSheetTimeTo24(rawTime);
    if (time24) {
      const canonicalDisplay = formatTimeDisplay(time24);
      if (rawTime !== canonicalDisplay) {
        padded[1] = canonicalDisplay;
        hadLegacyRestText = true;
      }
    }

    if (scanDateIso && time24 && daySeenTimes.has(time24)) {
      // Collapse duplicate/elongated time row under the same date
      hadLegacyRestText = true;
      const keepRowIdx = daySeenTimes.get(time24)!;
      if (rawDate && !cleanedGrid[keepRowIdx][0]) {
        cleanedGrid[keepRowIdx][0] = rawDate;
      }
      for (let c = 2; c < numCols; c++) {
        if (padded[c] && !cleanedGrid[keepRowIdx][c]) {
          cleanedGrid[keepRowIdx][c] = padded[c];
        }
      }
      continue;
    }

    const insertedIdx = cleanedGrid.length;
    if (scanDateIso && time24) {
      daySeenTimes.set(time24, insertedIdx);
    }
    cleanedGrid.push(padded);
  }

  const merges: { startRow: number; endRow: number; startCol: number; endCol: number }[] = [];
  const restBlocks: { startRow: number; endRow: number; startCol: number; endCol: number }[] = [];
  const bookedCells: { row: number; col: number; patientName: string }[] = [];

  // Group rows by day
  let activeDateIso: string | null = null;
  let dayStartRow = -1;
  const dayRanges: { startRow: number; endRow: number; dayOfWeek: number; dateIso: string }[] = [];

  for (let r = 1; r < cleanedGrid.length; r++) {
    const rawDate = (cleanedGrid[r][0] || '').trim();
    if (rawDate) {
      if (dayStartRow >= 0 && activeDateIso) {
        const [y, m, d] = activeDateIso.split('-').map(Number);
        const dow = new Date(y, (m || 1) - 1, d || 1).getDay();
        dayRanges.push({ startRow: dayStartRow, endRow: r, dayOfWeek: dow, dateIso: activeDateIso });
      }
      activeDateIso = parseSheetDateToIso(rawDate, fallbackYear, fallbackMonth);
      dayStartRow = r;
    }
  }
  if (dayStartRow >= 0 && activeDateIso) {
    const [y, m, d] = activeDateIso.split('-').map(Number);
    const dow = new Date(y, (m || 1) - 1, d || 1).getDay();
    dayRanges.push({ startRow: dayStartRow, endRow: cleanedGrid.length, dayOfWeek: dow, dateIso: activeDateIso });
  }

  for (const dr of dayRanges) {
    if (dr.endRow - dr.startRow > 1) {
      merges.push({ startRow: dr.startRow, endRow: dr.endRow, startCol: 0, endCol: 1 });
    }

    for (let c = 2; c < numCols; c++) {
      const th = colToTherapist.get(c);
      let inRestBlock = false;
      let blockStart = -1;

      for (let r = dr.startRow; r < dr.endRow; r++) {
        const cellVal = (cleanedGrid[r][c] || '').trim();
        const time24 = parseSheetTimeTo24(cleanedGrid[r][1] || '');

        if (cellVal.length > 0) {
          bookedCells.push({ row: r, col: c, patientName: cellVal });
          if (inRestBlock) {
            inRestBlock = false;
            const blockEnd = r;
            if (blockEnd - blockStart > 1) {
              merges.push({ startRow: blockStart, endRow: blockEnd, startCol: c, endCol: c + 1 });
            }
            restBlocks.push({ startRow: blockStart, endRow: blockEnd, startCol: c, endCol: c + 1 });
          }
        } else {
          const isRest =
            th && time24 ? isTherapistRestingAt(th, dr.dayOfWeek, timeToMinutes(time24), dr.dateIso) : false;
          if (isRest) {
            if (!inRestBlock) {
              inRestBlock = true;
              blockStart = r;
            }
          } else if (inRestBlock) {
            inRestBlock = false;
            const blockEnd = r;
            if (blockEnd - blockStart > 1) {
              merges.push({ startRow: blockStart, endRow: blockEnd, startCol: c, endCol: c + 1 });
            }
            restBlocks.push({ startRow: blockStart, endRow: blockEnd, startCol: c, endCol: c + 1 });
          }
        }
      }

      if (inRestBlock) {
        const blockEnd = dr.endRow;
        if (blockEnd - blockStart > 1) {
          merges.push({ startRow: blockStart, endRow: blockEnd, startCol: c, endCol: c + 1 });
        }
        restBlocks.push({ startRow: blockStart, endRow: blockEnd, startCol: c, endCol: c + 1 });
      }
    }
  }

  return { cleanedGrid, hadLegacyRestText, merges, restBlocks, bookedCells, numCols };
}

/**
 * Places ONLY patient's name into the Google Sheet Mastercopy Schedule under matching 3-letter month tab (e.g. "Nov").
 * If half-hour session (XX.30), dynamically inserts line between hours if needed.
 */
export async function syncAppointmentToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  appointment: Appointment,
  patient?: Patient,
  therapist?: Therapist
): Promise<{ success: boolean; url: string; skipped?: boolean }> {
  if (appointment.status === 'pending_approval' && !appointment.adminApproved) {
    return {
      success: false,
      url: '',
      skipped: true,
    };
  }

  try {
    const allTherapists = getTherapists();
    const activeStaff = therapist || allTherapists.find((t) => t.id === appointment.therapistId) || {
      id: appointment.therapistId,
      name: 'Dr Tan',
      residentCode: 'Resident A',
    } as Therapist;

    const patientName = patient?.fullName?.trim() || 'Patient';

    // 1. Resolve target 3-letter month tab (e.g. "Nov" for 2026-11-11)
    const monthTabName = getMonthTabFromDate(appointment.date);
    const [yStr, mStr] = appointment.date.split('-');
    const year = parseInt(yStr, 10) || 2026;
    const month = parseInt(mStr, 10) || 11;

    const tabInfo = await ensureMonthTabExists(accessToken, spreadsheetId, monthTabName);
    const targetTab = tabInfo.title;

    const existingValues = await fetchSheetValues(accessToken, spreadsheetId, targetTab);

    // Scenario 1: Tab is empty or uninitialized -> Generate full month grid
    if (!existingValues || existingValues.length <= 1) {
      const timetable = generateMonthTimetableData(year, month, allTherapists, [appointment], patient ? [patient] : []);
      await ensureSheetGridCapacity(
        accessToken,
        spreadsheetId,
        tabInfo.sheetId,
        timetable.rows.length,
        timetable.numCols
      );
      await writeRawRange(accessToken, spreadsheetId, targetTab, 'A1', timetable.rows);
      await applySheetFormattingAndMerges(
        accessToken,
        spreadsheetId,
        tabInfo.sheetId,
        timetable.merges,
        timetable.restBlocks,
        timetable.bookedCells,
        timetable.rows.length,
        timetable.numCols
      );
      markAppointmentsSheetSynced([appointment.id]);

      return {
        success: true,
        url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      };
    }

    // Scenario 2: Locate staff column
    let staffColIndex = -1;
    let headerRowIndex = 0;

    for (let r = 0; r < Math.min(existingValues.length, 6); r++) {
      const row = existingValues[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (matchesTherapist(row[c], activeStaff)) {
          staffColIndex = c;
          headerRowIndex = r;
          break;
        }
      }
      if (staffColIndex >= 0) break;
    }

    let addedNewStaffCol = false;
    if (staffColIndex < 0) {
      addedNewStaffCol = true;
      const headerRow = existingValues[headerRowIndex] || ['Date (DD/MM/YYYY)', 'Time'];
      staffColIndex = headerRow.length;
      headerRow.push(activeStaff.name);
      await writeRawRange(accessToken, spreadsheetId, targetTab, `A${headerRowIndex + 1}`, [headerRow]);
    }

    // Scenario 3: Scan ALL rows on appointment.date carrying forward merged Column A date
    let matchingRowIndex = -1;
    let existingOccupant = '';
    let activeDateIso: string | null = null;
    let insertionRowIndex = -1;
    let isDayFound = false;

    for (let r = headerRowIndex + 1; r < existingValues.length; r++) {
      const row = existingValues[r] || [];
      const dateCell = row[0] || '';
      if (dateCell.trim()) {
        activeDateIso = parseSheetDateToIso(dateCell, year, month) || null;
      }

      if (activeDateIso === appointment.date) {
        isDayFound = true;
        const timeCell = row[1] || '';
        if (matchesTime(timeCell, appointment.startTime)) {
          if (matchingRowIndex < 0) {
            matchingRowIndex = r;
          }
          const cellVal = (row[staffColIndex] || '').trim();
          if (cellVal && cellVal.toLowerCase() !== 'rest' && !existingOccupant) {
            existingOccupant = cellVal;
          }
        }
        // If searching for chronological insertion point for half-hour line
        const parsedRowTime = parseSheetTimeTo24(timeCell);
        if (
          matchingRowIndex < 0 &&
          insertionRowIndex < 0 &&
          parsedRowTime &&
          timeToMinutes(parsedRowTime) > timeToMinutes(appointment.startTime)
        ) {
          insertionRowIndex = r;
        }
      } else if (isDayFound && activeDateIso !== appointment.date) {
        // Passed the day
        if (insertionRowIndex < 0) {
          insertionRowIndex = r;
        }
        break;
      }
    }

    // Enforce one booking per date + time + practitioner block
    if (existingOccupant) {
      throw new Error(
        `Slot is occupied (${existingOccupant} is already booked under ${activeStaff.name} on ${formatDateDDMMYYYY(
          appointment.date
        )} at ${formatTimeDisplay(appointment.startTime)}).`
      );
    }

    // Fast path: if row already exists (no half-hour insertion, no legacy rest cleanup, no new column),
    // update BOTH value and emerald highlight of that single cell in 1 API batchUpdate call!
    if (matchingRowIndex >= 0 && !addedNewStaffCol) {
      const cleanId = extractSpreadsheetId(spreadsheetId);
      const cellHasLegacyRest = existingValues.some((r, idx) =>
        idx > headerRowIndex && r.some((cell) => typeof cell === 'string' && cell.trim().toLowerCase() === 'rest')
      );
      if (!cellHasLegacyRest) {
        const res = await sheetsFetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${cleanId}:batchUpdate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: [
              {
                updateCells: {
                  range: {
                    sheetId: tabInfo.sheetId,
                    startRowIndex: matchingRowIndex,
                    endRowIndex: matchingRowIndex + 1,
                    startColumnIndex: staffColIndex,
                    endColumnIndex: staffColIndex + 1,
                  },
                  rows: [
                    {
                      values: [
                        {
                          userEnteredValue: { stringValue: patientName },
                          userEnteredFormat: {
                            backgroundColor: { red: 0.82, green: 0.98, blue: 0.9 },
                            textFormat: { foregroundColor: { red: 0.02, green: 0.35, blue: 0.25 }, bold: true, fontSize: 10 },
                            horizontalAlignment: 'CENTER',
                            verticalAlignment: 'MIDDLE',
                          },
                        },
                      ],
                    },
                  ],
                  fields: 'userEnteredValue,userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
                },
              },
            ],
          }),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson?.error?.message || 'Failed to update appointment cell in Google Sheet');
        }

        invalidateSheetsCache(cleanId, targetTab);
        markAppointmentsSheetSynced([appointment.id]);
        return {
          success: true,
          url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
        };
      }
    }

    // Full grid path: inserting a new half-hour row, cleaning legacy rest text, or adding a new staff column
    const updatedValues = existingValues.map((r) => [...r]);
    let rowWasInserted = false;

    if (matchingRowIndex >= 0) {
      while (updatedValues[matchingRowIndex].length <= staffColIndex) {
        updatedValues[matchingRowIndex].push('');
      }
      updatedValues[matchingRowIndex][staffColIndex] = patientName;
    } else {
      rowWasInserted = true;
      const insertAt = insertionRowIndex >= 0 ? insertionRowIndex : updatedValues.length;
      const numCols = Math.max(updatedValues[headerRowIndex]?.length || 0, staffColIndex + 1);
      const newRow: string[] = new Array(numCols).fill('');
      newRow[0] = ''; // Blank because merged with day in Column A
      newRow[1] = formatTimeDisplay(appointment.startTime);
      newRow[staffColIndex] = patientName;
      updatedValues.splice(insertAt, 0, newRow);
    }

    const fmt = computeFormattingFromGrid(updatedValues, allTherapists, year, month);

    if (rowWasInserted || fmt.hadLegacyRestText) {
      await ensureSheetGridCapacity(
        accessToken,
        spreadsheetId,
        tabInfo.sheetId,
        fmt.cleanedGrid.length,
        fmt.numCols
      );
      await clearSheetTab(accessToken, spreadsheetId, targetTab);
      await writeRawRange(accessToken, spreadsheetId, targetTab, 'A1', fmt.cleanedGrid);
    } else {
      const cellA1 = `${colIndexToA1(staffColIndex)}${matchingRowIndex + 1}`;
      await writeRawRange(accessToken, spreadsheetId, targetTab, cellA1, [[patientName]]);
    }

    await applySheetFormattingAndMerges(
      accessToken,
      spreadsheetId,
      tabInfo.sheetId,
      fmt.merges,
      fmt.restBlocks,
      fmt.bookedCells,
      fmt.cleanedGrid.length,
      fmt.numCols
    );

    markAppointmentsSheetSynced([appointment.id]);

    return {
      success: true,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    };
  } catch (err) {
    console.error('Failed to sync appointment to Google Sheet:', err);
    throw err;
  }
}

/**
 * Bulk sync: pushes formatted timetable tabs for each month (e.g. Nov, Dec)
 * with merged dates, omitted Mondays, hourly layout, and dark grey rest hours.
 */
export async function syncAllAppointmentsToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  appointments: Appointment[],
  patients: Patient[],
  therapists: Therapist[]
): Promise<number> {
  const staffTherapists = therapists && therapists.length > 0 ? therapists : getTherapists();

  // Filter active appointments
  const activeApts = [...appointments].filter(
    (a) => a.status !== 'cancelled' && (a.status !== 'pending_approval' || a.adminApproved)
  );

  // Group appointments by "YYYY-MM"
  const monthsMap = new Map<string, Appointment[]>();
  for (const apt of activeApts) {
    const [y, m] = apt.date.split('-');
    if (y && m) {
      const key = `${y}-${parseInt(m, 10)}`;
      if (!monthsMap.has(key)) monthsMap.set(key, []);
      monthsMap.get(key)!.push(apt);
    }
  }

  // Ensure current clinic month (2026-11) is present
  if (!monthsMap.has('2026-11')) {
    monthsMap.set('2026-11', []);
  }

  // Also include upcoming month (2026-12)
  if (!monthsMap.has('2026-12')) {
    monthsMap.set('2026-12', []);
  }

  for (const [ym, aptList] of monthsMap.entries()) {
    const [yStr, mStr] = ym.split('-');
    const year = parseInt(yStr, 10);
    const month = parseInt(mStr, 10);
    const tabTitle = getShortMonthName(month);

    const tabInfo = await ensureMonthTabExists(accessToken, spreadsheetId, tabTitle);
    const resolvedTabTitle = tabInfo.title;

    const timetable = generateMonthTimetableData(year, month, staffTherapists, aptList, patients);
    await ensureSheetGridCapacity(
      accessToken,
      spreadsheetId,
      tabInfo.sheetId,
      timetable.rows.length,
      timetable.numCols
    );
    await clearSheetTab(accessToken, spreadsheetId, resolvedTabTitle);
    await writeRawRange(accessToken, spreadsheetId, resolvedTabTitle, 'A1', timetable.rows);
    await applySheetFormattingAndMerges(
      accessToken,
      spreadsheetId,
      tabInfo.sheetId,
      timetable.merges,
      timetable.restBlocks,
      timetable.bookedCells,
      timetable.rows.length,
      timetable.numCols
    );
  }

  markAppointmentsSheetSynced(activeApts.map((a) => a.id));
  setStoredSpreadsheetTab('Nov');
  return activeApts.length;
}

export interface GoogleSheetSlotCheck {
  isOccupied: boolean;
  occupantName?: string;
  source: 'google_sheet' | 'local_fallback';
  message?: string;
}

/**
 * Reads Google Sheet timetable to check if a proposed slot is already occupied.
 * Carries forward merged date in Column A.
 */
export async function checkSlotOccupiedInGoogleSheet(
  accessToken: string | null,
  spreadsheetId: string | null,
  dateIso: string,
  time24: string,
  therapist: Therapist
): Promise<GoogleSheetSlotCheck> {
  if (!spreadsheetId) {
    return { isOccupied: false, source: 'local_fallback' };
  }

  try {
    const monthTab = getMonthTabFromDate(dateIso);
    const targetTab = await resolveTargetTabName(accessToken, spreadsheetId, monthTab);
    const existingValues = await fetchSheetValues(accessToken, spreadsheetId, targetTab);

    if (!existingValues || existingValues.length <= 1) {
      return { isOccupied: false, source: 'google_sheet' };
    }

    // 1. Locate therapist column index in header row
    let staffColIndex = -1;
    let headerRowIndex = 0;
    for (let r = 0; r < Math.min(existingValues.length, 6); r++) {
      const row = existingValues[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (matchesTherapist(row[c], therapist)) {
          staffColIndex = c;
          headerRowIndex = r;
          break;
        }
      }
      if (staffColIndex >= 0) break;
    }

    // 2. Scan rows for matching date and time, carrying forward merged date
    const [yStr, mStr] = dateIso.split('-');
    const year = parseInt(yStr, 10) || 2026;
    const month = parseInt(mStr, 10) || 11;

    let activeDateIso: string | null = null;

    for (let r = headerRowIndex + 1; r < existingValues.length; r++) {
      const row = existingValues[r] || [];
      const dateCell = row[0] || '';
      if (dateCell.trim()) {
        activeDateIso = parseSheetDateToIso(dateCell, year, month) || null;
      }

      const isDateMatch = activeDateIso ? activeDateIso === dateIso : row.some((cell) => matchesDate(cell, dateIso));
      const hasTime = matchesTime(row[1] || '', time24);

      if (isDateMatch && hasTime) {
        const [yNum, mNum, dNum] = dateIso.split('-').map(Number);
        const dayOfWeek = new Date(yNum, (mNum || 1) - 1, dNum || 1).getDay();

        if (staffColIndex >= 0) {
          const cellValue = (row[staffColIndex] || '').trim();
          if (cellValue.length > 0 && cellValue.toLowerCase() !== 'rest') {
            return {
              isOccupied: true,
              occupantName: cellValue,
              source: 'google_sheet',
              message: `This slot is already occupied in the Google Sheet timetable by ${cellValue}.`,
            };
          }
          if (isTherapistRestingAt(therapist, dayOfWeek, timeToMinutes(time24), dateIso)) {
            return {
              isOccupied: true,
              occupantName: 'Staff Rest Hour',
              source: 'google_sheet',
              message: `Practitioner ${therapist.name} is unavailable (rest hour) during this time in Google Sheet.`,
            };
          }
        } else {
          for (let c = 2; c < row.length; c++) {
            const cellValue = (row[c] || '').trim();
            if (cellValue.length > 0 && cellValue.toLowerCase() !== 'rest') {
              return {
                isOccupied: true,
                occupantName: cellValue,
                source: 'google_sheet',
                message: `This slot is already occupied in the Google Sheet timetable by ${cellValue}.`,
              };
            }
          }
        }

        return { isOccupied: false, source: 'google_sheet' };
      }
    }

    return { isOccupied: false, source: 'google_sheet' };
  } catch (err: any) {
    console.warn('Could not read Google Sheet timetable for slot check:', err);
    return { isOccupied: false, source: 'local_fallback', message: err.message };
  }
}

/**
 * Fetches all occupied slots from the Google Sheet timetable across tabs.
 * Carries forward merged date in Column A.
 */
export async function fetchGoogleSheetOccupiedSlots(
  accessToken: string | null,
  spreadsheetId: string | null,
  therapists: Therapist[],
  tabName?: string
): Promise<Set<string>> {
  const occupiedSet = new Set<string>();
  if (!spreadsheetId) return occupiedSet;

  try {
    const targetTab = await resolveTargetTabName(accessToken, spreadsheetId, tabName || 'Nov');
    const existingValues = await fetchSheetValues(accessToken, spreadsheetId, targetTab);

    if (!existingValues || existingValues.length <= 1) return occupiedSet;

    const colToTherapistId = new Map<number, string>();
    for (let r = 0; r < Math.min(existingValues.length, 6); r++) {
      const row = existingValues[r] || [];
      for (let c = 0; c < row.length; c++) {
        for (const th of therapists) {
          if (matchesTherapist(row[c], th) && !colToTherapistId.has(c)) {
            colToTherapistId.set(c, th.id);
          }
        }
      }
    }

    let activeDateIso: string | null = null;
    for (let r = 1; r < existingValues.length; r++) {
      const row = existingValues[r] || [];
      const rawDate = row[0] || '';
      const rawTime = row[1] || '';

      if (rawDate.trim()) {
        activeDateIso = parseSheetDateToIso(rawDate) || rawDate;
      }

      const parsedDate = activeDateIso;
      const parsedTime = parseSheetTimeTo24(rawTime) || rawTime;

      if (!parsedDate || !parsedTime) continue;

      for (const [colIdx, thId] of colToTherapistId.entries()) {
        const val = (row[colIdx] || '').trim();
        if (val.length > 0 && val.toLowerCase() !== 'rest') {
          occupiedSet.add(`${parsedDate}_${parsedTime}_${thId}`);
        }
      }
    }
  } catch (err) {
    console.warn('Error fetching occupied slots from Google Sheet:', err);
  }

  return occupiedSet;
}

/**
 * Marks an appointment as completed in the Google Sheet:
 * - Adds a tick symbol (✓) in front of the patient's name
 * - Changes the cell background color to pale green ({ red: 0.86, green: 0.99, blue: 0.9 })
 */
export async function markAppointmentCompletedInGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  appointment: Appointment,
  patientName: string
): Promise<void> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const monthTabName = getMonthTabFromDate(appointment.date);
  const [yStr, mStr] = appointment.date.split('-');
  const year = parseInt(yStr, 10) || 2026;
  const month = parseInt(mStr, 10) || 11;

  const tabInfo = await ensureMonthTabExists(accessToken, cleanId, monthTabName);
  const targetTab = tabInfo.title;

  const existingValues = await fetchSheetValues(accessToken, cleanId, targetTab);
  if (!existingValues || existingValues.length <= 1) {
    throw new Error('Google Sheet timetable is uninitialized or empty.');
  }

  const allTherapists = getTherapists();
  const activeStaff = allTherapists.find((t) => t.id === appointment.therapistId);
  if (!activeStaff) {
    throw new Error('Therapist not found for appointment.');
  }

  let staffColIndex = -1;
  let headerRowIndex = 0;
  for (let r = 0; r < Math.min(existingValues.length, 6); r++) {
    const row = existingValues[r] || [];
    for (let c = 0; c < row.length; c++) {
      if (matchesTherapist(row[c], activeStaff)) {
        staffColIndex = c;
        headerRowIndex = r;
        break;
      }
    }
    if (staffColIndex >= 0) break;
  }

  if (staffColIndex < 0) {
    throw new Error('Practitioner column not found in Google Sheet.');
  }

  let matchingRowIndex = -1;
  let activeDateIso: string | null = null;

  for (let r = headerRowIndex + 1; r < existingValues.length; r++) {
    const row = existingValues[r] || [];
    const dateCell = row[0] || '';
    if (dateCell.trim()) {
      activeDateIso = parseSheetDateToIso(dateCell, year, month) || null;
    }
    if (activeDateIso === appointment.date) {
      const timeCell = row[1] || '';
      if (matchesTime(timeCell, appointment.startTime)) {
        matchingRowIndex = r;
        break;
      }
    }
  }

  if (matchingRowIndex < 0) {
    throw new Error('Appointment slot not found in Google Sheet timetable.');
  }

  const tickName = patientName.startsWith('✓') ? patientName : `✓ ${patientName}`;

  const res = await sheetsFetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${cleanId}:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        {
          updateCells: {
            range: {
              sheetId: tabInfo.sheetId,
              startRowIndex: matchingRowIndex,
              endRowIndex: matchingRowIndex + 1,
              startColumnIndex: staffColIndex,
              endColumnIndex: staffColIndex + 1,
            },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: { stringValue: tickName },
                    userEnteredFormat: {
                      backgroundColor: { red: 0.86, green: 0.99, blue: 0.9 }, // pale green
                      textFormat: { foregroundColor: { red: 0.02, green: 0.35, blue: 0.25 }, bold: true, fontSize: 10 },
                      horizontalAlignment: 'CENTER',
                      verticalAlignment: 'MIDDLE',
                    },
                  },
                ],
              },
            ],
            fields: 'userEnteredValue,userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || 'Failed to update cell color in Google Sheet.');
  }
  invalidateSheetsCache(cleanId, targetTab);
}

/**
 * Synchronizes appointments for a specific month tab (e.g., Oct, Nov) and returns the count.
 */
export async function syncMonthTabAppointments(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  monthApts: Appointment[],
  patients: Patient[],
  therapists: Therapist[],
  year = 2026
): Promise<number> {
  const staffTherapists = therapists && therapists.length > 0 ? therapists : getTherapists();
  const monthIdx = SHORT_MONTH_NAMES.findIndex((m) => m.toLowerCase() === tabTitle.toLowerCase());
  const monthNum = monthIdx >= 0 ? monthIdx + 1 : 11;
  const yr = monthNum === 1 && year === 2026 ? 2027 : year;

  const tabInfo = await ensureMonthTabExists(accessToken, spreadsheetId, tabTitle);
  const resolvedTabTitle = tabInfo.title;

  const timetable = generateMonthTimetableData(yr, monthNum, staffTherapists, monthApts, patients);
  await ensureSheetGridCapacity(
    accessToken,
    spreadsheetId,
    tabInfo.sheetId,
    timetable.rows.length,
    timetable.numCols
  );
  await clearSheetTab(accessToken, spreadsheetId, resolvedTabTitle);
  await writeRawRange(accessToken, spreadsheetId, resolvedTabTitle, 'A1', timetable.rows);
  await applySheetFormattingAndMerges(
    accessToken,
    spreadsheetId,
    tabInfo.sheetId,
    timetable.merges,
    timetable.restBlocks,
    timetable.bookedCells,
    timetable.rows.length,
    timetable.numCols
  );

  markAppointmentsSheetSynced(monthApts.map((a) => a.id));
  return monthApts.length;
}

/**
 * Add-only Google Sheet sync when a new resident is added to the app:
 * Updates existing month timetable tabs ONLY (adds the new resident column and applies
 * operating/rest hours from effectiveDate/effectiveTime onwards; does not create/update a Residents tab).
 */
export async function syncNewResidentToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  therapist: Therapist,
  effectiveDate: string = getClinicCurrentDate(),
  effectiveTime: string = getClinicCurrentTime()
): Promise<{ updatedMonthTabs: string[] }> {
  const res = await syncEditedResidentToGoogleSheet(
    accessToken,
    spreadsheetId,
    therapist,
    therapist.name,
    effectiveDate,
    effectiveTime
  );
  return { updatedMonthTabs: res.updatedMonthTabs };
}

/**
 * Auto-syncs an edited resident's details & operating hours to Google Sheets:
 * Updates existing month timetable tabs ONLY from (effectiveDate, effectiveTime) onwards,
 * preserving all already-passed dates and times untouched (does not update a Residents tab).
 */
export async function syncEditedResidentToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  therapist: Therapist,
  previousName: string,
  effectiveDate: string,
  effectiveTime: string
): Promise<{ updatedMonthTabs: string[] }> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const metadata = await fetchSpreadsheetMetadata(accessToken, cleanId);

  // Update month timetable tabs ONLY from (effectiveDate, effectiveTime) onwards
  const updatedMonthTabs: string[] = [];
  const monthSheets = (metadata.sheets || []).filter((s) =>
    SHORT_MONTH_NAMES.some((m) => m.toLowerCase() === s.title.toLowerCase())
  );

  const prevMatcher = { ...therapist, name: previousName };
  const effectiveTimeMin = timeToMinutes(effectiveTime);

  for (const sheet of monthSheets) {
    try {
      const existingValues = await fetchSheetValues(accessToken, cleanId, sheet.title);
      if (!existingValues || existingValues.length <= 1) continue;

      const monthIdx = SHORT_MONTH_NAMES.findIndex(
        (m) => m.toLowerCase() === sheet.title.toLowerCase()
      );
      const fallbackMonth = monthIdx >= 0 ? monthIdx + 1 : 11;
      const effYear = parseInt(effectiveDate.split('-')[0], 10) || 2026;
      let inferredYear = fallbackMonth === 1 && effYear === 2026 ? 2027 : effYear;

      // Locate header row and column for this resident (checking both current and previous name)
      let headerRowIndex = 0;
      let staffColIndex = -1;
      for (let r = 0; r < Math.min(existingValues.length, 6); r++) {
        const row = existingValues[r] || [];
        for (let c = 2; c < row.length; c++) {
          if (matchesTherapist(row[c], therapist) || matchesTherapist(row[c], prevMatcher)) {
            staffColIndex = c;
            headerRowIndex = r;
            break;
          }
        }
        if (staffColIndex >= 0) break;
      }

      // Infer actual year from Column A if present
      for (let r = headerRowIndex + 1; r < Math.min(existingValues.length, 40); r++) {
        const dCell = (existingValues[r]?.[0] || '').trim();
        const yearMatch = dCell.match(/\b(20\d{2})\b/);
        if (yearMatch) {
          inferredYear = parseInt(yearMatch[1], 10);
          break;
        }
      }

      // Scan rows to locate cutoffRowIndex >= (effectiveDate, effectiveTime)
      let activeDateIso: string | null = null;
      let cutoffRowIndex = -1;
      let effectiveDayStartRow = -1;
      const rowMeta: { row: number; dateIso: string; time24: string | null }[] = [];

      for (let r = headerRowIndex + 1; r < existingValues.length; r++) {
        const row = existingValues[r] || [];
        const dateCell = (row[0] || '').trim();
        if (dateCell) {
          activeDateIso = parseSheetDateToIso(dateCell, inferredYear, fallbackMonth) || null;
        }
        if (!activeDateIso) continue;

        if (activeDateIso === effectiveDate && effectiveDayStartRow < 0) {
          effectiveDayStartRow = r;
        }

        const time24 = parseSheetTimeTo24(row[1] || '');
        rowMeta.push({ row: r, dateIso: activeDateIso, time24 });

        if (cutoffRowIndex < 0) {
          const isAtOrAfter =
            activeDateIso > effectiveDate ||
            (activeDateIso === effectiveDate &&
              time24 !== null &&
              timeToMinutes(time24) >= effectiveTimeMin);
          if (isAtOrAfter) {
            cutoffRowIndex = r;
          }
        }
      }

      // Skip tabs completely in the past (no rows >= effectiveDate + effectiveTime)
      if (cutoffRowIndex < 0) continue;

      if (staffColIndex < 0) {
        const headerRow = existingValues[headerRowIndex] || ['Date (DD/MM/YYYY)', 'Time'];
        staffColIndex = Math.max(headerRow.length, 2);
        await ensureSheetGridCapacity(
          accessToken,
          cleanId,
          sheet.sheetId,
          existingValues.length,
          staffColIndex + 1
        );
        await writeRawRange(
          accessToken,
          cleanId,
          sheet.title,
          `${colIndexToA1(staffColIndex)}${headerRowIndex + 1}`,
          [[therapist.name]]
        );
      } else if ((existingValues[headerRowIndex]?.[staffColIndex] || '').trim() !== therapist.name.trim()) {
        await writeRawRange(
          accessToken,
          cleanId,
          sheet.title,
          `${colIndexToA1(staffColIndex)}${headerRowIndex + 1}`,
          [[therapist.name]]
        );
      }

      // Strip legacy "Rest" text ONLY from cutoffRowIndex onwards so past cells remain untouched
      let hasLegacyRestFromCutoff = false;
      const colValuesFromCutoff: string[][] = [];
      for (let r = cutoffRowIndex; r < existingValues.length; r++) {
        const rawVal = (existingValues[r]?.[staffColIndex] || '').trim();
        if (rawVal.toLowerCase() === 'rest') {
          hasLegacyRestFromCutoff = true;
          colValuesFromCutoff.push(['']);
        } else {
          colValuesFromCutoff.push([rawVal]);
        }
      }
      if (hasLegacyRestFromCutoff && colValuesFromCutoff.length > 0) {
        const colLetter = colIndexToA1(staffColIndex);
        await writeRawRange(
          accessToken,
          cleanId,
          sheet.title,
          `${colLetter}${cutoffRowIndex + 1}`,
          colValuesFromCutoff
        );
      }

      // Recompute rest blocks & booked highlights per day ONLY for rows >= cutoffRowIndex
      // (plus any passed slice on effectiveDate if a rest block was split by unmergeCells)
      const scanStartRow =
        effectiveDayStartRow >= 0 && effectiveDayStartRow < cutoffRowIndex
          ? effectiveDayStartRow
          : cutoffRowIndex;

      const restBlocks: { startRow: number; endRow: number }[] = [];
      const merges: { startRow: number; endRow: number }[] = [];
      const bookedRows: number[] = [];

      // Group rowMeta entries from scanStartRow onwards by dateIso
      const byDay: { dateIso: string; rows: { row: number; time24: string | null }[] }[] = [];
      for (const rm of rowMeta) {
        if (rm.row < scanStartRow) continue;
        const last = byDay[byDay.length - 1];
        if (!last || last.dateIso !== rm.dateIso) {
          byDay.push({ dateIso: rm.dateIso, rows: [{ row: rm.row, time24: rm.time24 }] });
        } else {
          last.rows.push({ row: rm.row, time24: rm.time24 });
        }
      }

      for (const dayGroup of byDay) {
        const [yNum, mNum, dNum] = dayGroup.dateIso.split('-').map(Number);
        const dayOfWeek = new Date(yNum, (mNum || 1) - 1, dNum || 1).getDay();

        // If cutoff falls mid-day on effectiveDate, keep passed portion (< cutoffRowIndex)
        // in its own separate block so passed hours keep their previous schedule cleanly.
        const segments =
          dayGroup.rows.some((r) => r.row < cutoffRowIndex) &&
          dayGroup.rows.some((r) => r.row >= cutoffRowIndex)
            ? [
                dayGroup.rows.filter((r) => r.row < cutoffRowIndex),
                dayGroup.rows.filter((r) => r.row >= cutoffRowIndex),
              ]
            : [dayGroup.rows];

        for (const segRows of segments) {
          let inRest = false;
          let blockStart = -1;

          for (const item of segRows) {
            const cellVal = (existingValues[item.row]?.[staffColIndex] || '').trim();
            const isBooked = cellVal.length > 0 && cellVal.toLowerCase() !== 'rest';
            const isPastSplitSegment = item.row < cutoffRowIndex;

            if (isBooked) {
              if (!isPastSplitSegment) bookedRows.push(item.row);
              if (inRest) {
                inRest = false;
                const blockEnd = item.row;
                if (blockEnd - blockStart > 1) merges.push({ startRow: blockStart, endRow: blockEnd });
                restBlocks.push({ startRow: blockStart, endRow: blockEnd });
              }
              continue;
            }

            const isRest = item.time24
              ? isTherapistRestingAt(therapist, dayOfWeek, timeToMinutes(item.time24), dayGroup.dateIso)
              : false;

            if (isRest) {
              if (!inRest) {
                inRest = true;
                blockStart = item.row;
              }
            } else if (inRest) {
              inRest = false;
              const blockEnd = item.row;
              if (blockEnd - blockStart > 1) merges.push({ startRow: blockStart, endRow: blockEnd });
              restBlocks.push({ startRow: blockStart, endRow: blockEnd });
            }
          }

          if (inRest && segRows.length > 0) {
            const blockEnd = segRows[segRows.length - 1].row + 1;
            if (blockEnd - blockStart > 1) merges.push({ startRow: blockStart, endRow: blockEnd });
            restBlocks.push({ startRow: blockStart, endRow: blockEnd });
          }
        }
      }

      const requests: any[] = [
        // Format header cell in case column was newly added
        {
          repeatCell: {
            range: {
              sheetId: sheet.sheetId,
              startRowIndex: headerRowIndex,
              endRowIndex: headerRowIndex + 1,
              startColumnIndex: staffColIndex,
              endColumnIndex: staffColIndex + 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.06, green: 0.44, blue: 0.42 },
                textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
          },
        },
        // Unmerge ONLY from cutoffRowIndex onwards on this resident's column
        {
          unmergeCells: {
            range: {
              sheetId: sheet.sheetId,
              startRowIndex: cutoffRowIndex,
              endRowIndex: existingValues.length,
              startColumnIndex: staffColIndex,
              endColumnIndex: staffColIndex + 1,
            },
          },
        },
        // Reset cells from cutoffRowIndex onwards to clean white
        {
          repeatCell: {
            range: {
              sheetId: sheet.sheetId,
              startRowIndex: cutoffRowIndex,
              endRowIndex: existingValues.length,
              startColumnIndex: staffColIndex,
              endColumnIndex: staffColIndex + 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 1, green: 1, blue: 1 },
                textFormat: { foregroundColor: { red: 0.06, green: 0.09, blue: 0.16 }, bold: false, fontSize: 10 },
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
          },
        },
      ];

      for (const m of merges) {
        if (m.endRow - m.startRow > 1) {
          requests.push({
            mergeCells: {
              range: {
                sheetId: sheet.sheetId,
                startRowIndex: m.startRow,
                endRowIndex: m.endRow,
                startColumnIndex: staffColIndex,
                endColumnIndex: staffColIndex + 1,
              },
              mergeType: 'MERGE_ALL',
            },
          });
        }
      }

      for (const rb of restBlocks) {
        requests.push({
          repeatCell: {
            range: {
              sheetId: sheet.sheetId,
              startRowIndex: rb.startRow,
              endRowIndex: rb.endRow,
              startColumnIndex: staffColIndex,
              endColumnIndex: staffColIndex + 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.28, green: 0.33, blue: 0.41 },
                textFormat: { foregroundColor: { red: 0.92, green: 0.94, blue: 0.96 }, bold: true, fontSize: 9 },
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
          },
        });
      }

      for (const bRow of bookedRows) {
        requests.push({
          repeatCell: {
            range: {
              sheetId: sheet.sheetId,
              startRowIndex: bRow,
              endRowIndex: bRow + 1,
              startColumnIndex: staffColIndex,
              endColumnIndex: staffColIndex + 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.82, green: 0.98, blue: 0.9 },
                textFormat: { foregroundColor: { red: 0.02, green: 0.35, blue: 0.25 }, bold: true, fontSize: 10 },
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
          },
        });
      }

      const CHUNK_SIZE = 500;
      for (let i = 0; i < requests.length; i += CHUNK_SIZE) {
        const chunk = requests.slice(i, i + CHUNK_SIZE);
        await sheetsFetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${cleanId}:batchUpdate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ requests: chunk }),
        });
      }

      invalidateSheetsCache(cleanId, sheet.title);
      updatedMonthTabs.push(sheet.title);
    } catch (err) {
      console.warn(`Could not sync edited resident hours to tab ${sheet.title}:`, err);
    }
  }

  return { updatedMonthTabs };
}

export interface SheetCellEntry {
  date: string;
  time24: string;
  therapistId: string;
  columnHeader: string;
  cellText: string;
}

export interface SheetTabSlotInspection {
  tabExists: boolean;
  isTabEmpty?: boolean;
  slotValues: Map<string, string>; // key: `${dateIso}_${time24}_${therapistId}` -> trimmed raw cell text
  columnHeaders?: Record<string, string>; // therapistId -> exact sheet column header label
  entries?: SheetCellEntry[]; // non-rest populated cells in chronological order
}

export interface DirectSheetImportCandidate {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: 30 | 60;
  detectedTherapistId: string;
  columnHeader: string;
  rawCellText: string;
  normalizedName: string;
  extractedPhoneHint: string;
  matchingPatients: Patient[];
  hasSlotConflict: boolean;
  conflictReason?: string;
}

/**
 * Inspects a specific month tab in the connected Google Sheet and returns a map of
 * `${dateIso}_${time24}_${therapistId}` -> cell text plus column headers & populated entries.
 */
export async function fetchTabBookedSlotsMap(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  therapists: Therapist[]
): Promise<SheetTabSlotInspection> {
  const slotValues = new Map<string, string>();
  const columnHeaders: Record<string, string> = {};
  const entries: SheetCellEntry[] = [];

  if (!accessToken || !spreadsheetId || !tabTitle) {
    return { tabExists: false, isTabEmpty: true, slotValues, columnHeaders, entries };
  }

  const cleanId = extractSpreadsheetId(spreadsheetId);
  const metadata = await fetchSpreadsheetMetadata(accessToken, cleanId);
  const matchedTab = (metadata.sheets || []).find(
    (s) => s.title.toLowerCase() === tabTitle.trim().toLowerCase()
  );

  if (!matchedTab) {
    return { tabExists: false, isTabEmpty: true, slotValues, columnHeaders, entries };
  }

  const existingValues = await fetchSheetValues(accessToken, cleanId, matchedTab.title);
  if (!existingValues || existingValues.length <= 1) {
    return { tabExists: true, isTabEmpty: true, slotValues, columnHeaders, entries };
  }

  const staffList = therapists && therapists.length > 0 ? therapists : getTherapists();
  const colToTherapistId = new Map<number, string>();
  let headerRowIndex = 0;

  for (let r = 0; r < Math.min(existingValues.length, 6); r++) {
    const row = existingValues[r] || [];
    let rowMatched = 0;
    for (let c = 2; c < row.length; c++) {
      for (const th of staffList) {
        if (matchesTherapist(row[c], th) && !colToTherapistId.has(c)) {
          colToTherapistId.set(c, th.id);
          columnHeaders[th.id] = (row[c] || '').trim() || th.name;
          rowMatched++;
          break;
        }
      }
    }
    if (rowMatched > 0) {
      headerRowIndex = r;
      break;
    }
  }

  const monthIdx = SHORT_MONTH_NAMES.findIndex(
    (m) => m.toLowerCase() === matchedTab.title.trim().toLowerCase()
  );
  const fallbackMonth = monthIdx >= 0 ? monthIdx + 1 : 11;
  let fallbackYear = fallbackMonth === 1 ? 2027 : 2026;

  // Infer actual year from Column A if present
  for (let r = headerRowIndex + 1; r < Math.min(existingValues.length, 40); r++) {
    const dCell = (existingValues[r]?.[0] || '').trim();
    const yearMatch = dCell.match(/\b(20\d{2})\b/);
    if (yearMatch) {
      fallbackYear = parseInt(yearMatch[1], 10);
      break;
    }
  }

  let activeDateIso: string | null = null;
  for (let r = headerRowIndex + 1; r < existingValues.length; r++) {
    const row = existingValues[r] || [];
    const rawDate = (row[0] || '').trim();
    const rawTime = (row[1] || '').trim();

    if (rawDate) {
      const parsedDate = parseSheetDateToIso(rawDate, fallbackYear, fallbackMonth);
      if (parsedDate) {
        activeDateIso = parsedDate;
      }
    }

    const parsedTime = parseSheetTimeTo24(rawTime);
    if (!activeDateIso || !parsedTime) continue;

    for (const [colIdx, thId] of colToTherapistId.entries()) {
      const val = (row[colIdx] || '').trim();
      slotValues.set(`${activeDateIso}_${parsedTime}_${thId}`, val);

      const stripped = val.replace(/^[✓✔☑]\s*/, '').trim();
      if (stripped && stripped.toLowerCase() !== 'rest') {
        entries.push({
          date: activeDateIso,
          time24: parsedTime,
          therapistId: thId,
          columnHeader: columnHeaders[thId] || thId,
          cellText: val,
        });
      }
    }
  }

  return { tabExists: true, isTabEmpty: false, slotValues, columnHeaders, entries };
}

function parseSheetCellPatientInfo(rawCellText: string): {
  normalizedName: string;
  extractedPhoneHint: string;
} {
  let working = (rawCellText || '').replace(/^[✓✔☑]\s*/, '').trim();
  let extractedPhoneHint = '';

  const phoneMatch = working.match(/(?:\+?\d[\d\s-]{6,15}\d)/);
  if (phoneMatch) {
    extractedPhoneHint = phoneMatch[0].replace(/\s+/g, '').trim();
    working = working.replace(phoneMatch[0], ' ');
  }

  working = working
    .replace(/\(\s*(?:new(?:\s*case)?|recurring|30m|60m|1h)?\s*\)/gi, ' ')
    .replace(/[()\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    normalizedName: working || rawCellText.replace(/^[✓✔☑]\s*/, '').trim(),
    extractedPhoneHint,
  };
}

/**
 * Pure diff helper (0 API calls) that inspects already-fetched Google Sheet entries against
 * clinic appointments & patient records, coalesces adjacent 30m cells, and flags duplicate-name matches.
 */
export function detectDirectSheetImportCandidates(
  inspection: SheetTabSlotInspection | null,
  appointments: Appointment[],
  patients: Patient[],
  therapists: Therapist[],
  filterTherapistId?: string
): DirectSheetImportCandidate[] {
  if (!inspection || !inspection.tabExists || !inspection.entries || inspection.entries.length === 0) {
    return [];
  }

  const patientMap = new Map(patients.map((p) => [p.id, p]));
  const therapistMap = new Map(therapists.map((t) => [t.id, t]));

  interface IntermediateEntry extends SheetCellEntry {
    normalizedName: string;
    extractedPhoneHint: string;
    hasSlotConflict: boolean;
    conflictReason?: string;
  }

  const unlinkedEntries: IntermediateEntry[] = [];

  for (const entry of inspection.entries) {
    if (filterTherapistId && entry.therapistId !== filterTherapistId) continue;

    const { normalizedName, extractedPhoneHint } = parseSheetCellPatientInfo(entry.cellText);
    const cleanCellLower = normalizedName.toLowerCase();
    if (!cleanCellLower || cleanCellLower === 'rest') continue;

    const slotStartMin = timeToMinutes(entry.time24);
    const slotEndMin = slotStartMin + 30;

    const overlappingApts = appointments.filter((a) => {
      if (a.status === 'cancelled') return false;
      if (a.therapistId !== entry.therapistId || a.date !== entry.date) return false;
      const aptStart = timeToMinutes(a.startTime);
      const aptEnd = timeToMinutes(a.endTime);
      return Math.max(slotStartMin, aptStart) < Math.min(slotEndMin, aptEnd);
    });

    const isAlreadyInApp = overlappingApts.some((apt) => {
      const patName = (patientMap.get(apt.patientId)?.fullName || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
      if (!patName) return false;
      return (
        patName === cleanCellLower ||
        patName.includes(cleanCellLower) ||
        cleanCellLower.includes(patName)
      );
    });

    if (isAlreadyInApp) {
      continue;
    }

    let hasSlotConflict = false;
    let conflictReason: string | undefined;
    if (overlappingApts.length > 0) {
      hasSlotConflict = true;
      const existingPatName =
        patientMap.get(overlappingApts[0].patientId)?.fullName || 'another patient';
      conflictReason = `App already has ${existingPatName} booked at this slot`;
    }

    unlinkedEntries.push({
      ...entry,
      normalizedName,
      extractedPhoneHint,
      hasSlotConflict,
      conflictReason,
    });
  }

  // Group by (therapistId, date) to coalesce back-to-back 30-min cells with the same patient text
  const grouped = new Map<string, IntermediateEntry[]>();
  for (const item of unlinkedEntries) {
    const gKey = `${item.therapistId}__${item.date}`;
    const list = grouped.get(gKey) || [];
    list.push(item);
    grouped.set(gKey, list);
  }

  const candidates: DirectSheetImportCandidate[] = [];

  for (const list of grouped.values()) {
    list.sort((a, b) => timeToMinutes(a.time24) - timeToMinutes(b.time24));

    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      const next = list[i + 1];
      const curStartMin = timeToMinutes(cur.time24);

      const canCoalesce =
        Boolean(next) &&
        !cur.hasSlotConflict &&
        !next.hasSlotConflict &&
        timeToMinutes(next.time24) === curStartMin + 30 &&
        cur.normalizedName.toLowerCase() === next.normalizedName.toLowerCase();

      const durationMinutes: 30 | 60 = canCoalesce ? 60 : 30;
      const endTime = minutesToTime(curStartMin + durationMinutes);

      const cleanTargetLower = cur.normalizedName.toLowerCase().replace(/\s+/g, ' ');
      const matchingPatients = patients.filter(
        (p) => p.fullName.trim().toLowerCase().replace(/\s+/g, ' ') === cleanTargetLower
      );

      const thObj = therapistMap.get(cur.therapistId);
      candidates.push({
        id: `sheet_imp_${cur.date}_${cur.time24.replace(':', '')}_${cur.therapistId}`,
        date: cur.date,
        startTime: cur.time24,
        endTime,
        durationMinutes,
        detectedTherapistId: cur.therapistId,
        columnHeader: cur.columnHeader || (thObj ? `${thObj.residentCode} (${thObj.name})` : cur.therapistId),
        rawCellText: cur.cellText,
        normalizedName: cur.normalizedName,
        extractedPhoneHint: cur.extractedPhoneHint || next?.extractedPhoneHint || '',
        matchingPatients,
        hasSlotConflict: cur.hasSlotConflict,
        conflictReason: cur.conflictReason,
      });

      if (canCoalesce) {
        i++; // Skip next 30-min cell already merged into 60m block
      }
    }
  }

  candidates.sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : a.startTime !== b.startTime
      ? a.startTime.localeCompare(b.startTime)
      : a.columnHeader.localeCompare(b.columnHeader)
  );

  return candidates;
}


