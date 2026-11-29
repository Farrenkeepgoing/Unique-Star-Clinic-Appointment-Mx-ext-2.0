import { Therapist, Appointment, TimeSlot, CaseType, DaySchedule } from '../types';

export const MAX_DAILY_PATIENTS = 20;

// Current Clinic anchor date and time (follows today's actual date)
export function getClinicCurrentDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getClinicCurrentTime(): string {
  const d = new Date();
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function getMalaysiaCurrentDateTime(): { date: string; time: string; minutes: number } {
  const now = new Date();
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const y = get('year');
    const m = get('month');
    const d = get('day');
    let h = Number(get('hour'));
    if (h === 24) h = 0;
    const min = Number(get('minute'));
    const hStr = String(h).padStart(2, '0');
    const minStr = String(min).padStart(2, '0');
    return {
      date: `${y}-${m}-${d}`,
      time: `${hStr}:${minStr}`,
      minutes: h * 60 + min,
    };
  } catch {
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    const myt = new Date(utcMs + 8 * 3600000);
    const y = myt.getFullYear();
    const m = String(myt.getMonth() + 1).padStart(2, '0');
    const d = String(myt.getDate()).padStart(2, '0');
    const h = myt.getHours();
    const min = myt.getMinutes();
    return {
      date: `${y}-${m}-${d}`,
      time: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
      minutes: h * 60 + min,
    };
  }
}

// Helper to convert "HH:MM" to minutes from midnight
export function timeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

// Helper to convert minutes from midnight to "HH:MM"
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

// Format "HH:MM" to "h:mm A" (e.g., "09:30 AM", "06:00 PM")
export function formatTimeDisplay(timeStr: string): string {
  if (!timeStr) return '';
  const [hStr, mStr] = timeStr.split(':');
  const h = parseInt(hStr, 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 === 0 ? 12 : h % 12;
  return `${displayH}:${mStr} ${ampm}`;
}

// Format "YYYY-MM-DD" to "DD/MM/YYYY" (e.g., "20/10/2026")
export function formatDateDDMMYYYY(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const [y, m, d] = parts;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    return dateStr;
  } catch {
    return dateStr;
  }
}

/**
 * Checks if a date is strictly in the past (before clinic current date)
 */
export function isDateInPast(dateStr: string, refDate = getClinicCurrentDate()): boolean {
  return dateStr < refDate;
}

/**
 * Checks if a specific date and time is in the past.
 * Rule: "In all tab, unable to add appointments on the date and time passed."
 */
export function isDateTimeInPast(
  dateStr: string,
  timeStr: string,
  refDate = getClinicCurrentDate(),
  refTime = getClinicCurrentTime()
): boolean {
  if (dateStr < refDate) return true;
  if (dateStr > refDate) return false;
  // If same date, check if time has passed
  return timeToMinutes(timeStr) <= timeToMinutes(refTime);
}

const DAY_NAME_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

function parseSingleTimeTokenTo24(token: string): string | null {
  const cleaned = token.trim().toLowerCase().replace(/\s+/g, '');
  const m = cleaned.match(/^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const mins = m[2] ? parseInt(m[2], 10) : 0;
  const ap = m[3];
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h < 0 || h > 23 || mins < 0 || mins > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function parseDaysExpression(daysText: string): number[] {
  const lower = daysText.toLowerCase().trim();
  if (!lower) return [];
  if (lower.includes('all day') || lower.includes('daily') || lower.includes('every day')) {
    return [0, 2, 3, 4, 5, 6];
  }

  const orderedCycle = [1, 2, 3, 4, 5, 6, 0]; // Mon -> Sun
  const result = new Set<number>();

  // Split by comma or "&" or "and"
  const parts = lower.split(/,|&|\band\b/i).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(
      /(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\s*(?:-|–|—|to)\s*(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)/i
    );
    if (rangeMatch) {
      const startDay = DAY_NAME_MAP[rangeMatch[1].toLowerCase()];
      const endDay = DAY_NAME_MAP[rangeMatch[2].toLowerCase()];
      if (startDay !== undefined && endDay !== undefined) {
        const sIdx = orderedCycle.indexOf(startDay);
        const eIdx = orderedCycle.indexOf(endDay);
        if (sIdx >= 0 && eIdx >= 0) {
          let i = sIdx;
          for (let guard = 0; guard < 7; guard++) {
            const d = orderedCycle[i % 7];
            if (d !== 1) result.add(d); // Clinic closed Mondays
            if (i % 7 === eIdx) break;
            i++;
          }
        }
      }
      continue;
    }

    const tokenMatches = part.match(
      /sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?/gi
    );
    if (tokenMatches) {
      for (const tok of tokenMatches) {
        const d = DAY_NAME_MAP[tok.toLowerCase()];
        if (d !== undefined && d !== 1) result.add(d);
      }
    }
  }

  return Array.from(result);
}

/**
 * Parses human-readable operating hours text (e.g. "Tue–Sun: 9am–9pm (Fri: 9am–6pm)")
 * into a day-of-week schedule map. Falls back cleanly if unparseable.
 */
export function parseScheduleDescriptionToDays(
  description: string,
  fallbackSchedule?: Record<number, DaySchedule>
): Record<number, DaySchedule> {
  const defaultSchedule: Record<number, DaySchedule> = fallbackSchedule || {
    0: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' },
    2: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' },
    3: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' },
    4: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' },
    5: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' },
    6: { start: '09:00', end: '21:00', lunchStart: '13:00', lunchEnd: '14:00' },
  };

  if (!description || !description.trim()) return defaultSchedule;

  // Separate parenthetical overrides like "(Fri: 9am-6pm)" to apply after main segments
  const parenOverrides: string[] = [];
  const mainText = description.replace(/\(([^)]+)\)/g, (_m, inner) => {
    parenOverrides.push(inner);
    return ' ';
  });

  const segments = [
    ...mainText.split(/[;·|\n]+/).map((s) => s.trim()).filter(Boolean),
    ...parenOverrides.map((s) => s.trim()).filter(Boolean),
  ];

  const parsed: Record<number, DaySchedule> = {};
  let hasAnyParsed = false;

  for (const seg of segments) {
    if (/closed|off/i.test(seg) && !/\d/.test(seg)) {
      const closedDays = parseDaysExpression(seg);
      for (const cd of closedDays) {
        delete parsed[cd];
      }
      continue;
    }

    const timeRangeMatch = seg.match(
      /(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s*(?:-|–|—|to)\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)/i
    );
    if (!timeRangeMatch) continue;

    let start24 = parseSingleTimeTokenTo24(timeRangeMatch[1]);
    let end24 = parseSingleTimeTokenTo24(timeRangeMatch[2]);
    if (!start24 || !end24) continue;

    // Handle cases like "9–6pm" where start lacks am/pm
    if (
      !/am|pm/i.test(timeRangeMatch[1]) &&
      /pm/i.test(timeRangeMatch[2]) &&
      timeToMinutes(start24) > timeToMinutes(end24)
    ) {
      // Wait: e.g. "9-9pm" -> 09:00 to 21:00
      const startH = parseInt(start24.split(':')[0], 10);
      if (startH >= 1 && startH <= 11) {
        start24 = `${String(startH).padStart(2, '0')}:${start24.split(':')[1]}`;
      }
    }
    if (timeToMinutes(end24) <= timeToMinutes(start24)) {
      const endH = parseInt(end24.split(':')[0], 10);
      if (endH < 12) {
        end24 = `${String(endH + 12).padStart(2, '0')}:${end24.split(':')[1]}`;
      }
    }

    const daysPart = seg.slice(0, timeRangeMatch.index).replace(/[:\s]+$/, '').trim();
    let days = parseDaysExpression(daysPart);
    if (days.length === 0) {
      days = [0, 2, 3, 4, 5, 6];
    }

    const durationMin = timeToMinutes(end24) - timeToMinutes(start24);
    for (const d of days) {
      const existingDay = fallbackSchedule?.[d];
      const shouldKeepLunch = durationMin >= 360;
      parsed[d] = {
        start: start24,
        end: end24,
        ...(shouldKeepLunch
          ? {
              lunchStart: existingDay?.lunchStart || '13:00',
              lunchEnd: existingDay?.lunchEnd || '14:00',
            }
          : {}),
      };
      hasAnyParsed = true;
    }
  }

  return hasAnyParsed ? parsed : defaultSchedule;
}

/**
 * Resolves the therapist's scheduleByDay effective for a specific date (and optional time),
 * preserving previous operating hours for dates/times before an edit timestamp.
 */
export function getEffectiveScheduleByDay(
  therapist: Therapist,
  dateStr: string,
  timeStr: string = '23:59'
): Record<number, DaySchedule> {
  if (!therapist.scheduleHistory || therapist.scheduleHistory.length === 0) {
    return therapist.scheduleByDay;
  }

  let chosen = therapist.scheduleHistory[0].scheduleByDay || therapist.scheduleByDay;
  for (const entry of therapist.scheduleHistory) {
    if (
      entry.effectiveDate < dateStr ||
      (entry.effectiveDate === dateStr && entry.effectiveTime <= timeStr)
    ) {
      chosen = entry.scheduleByDay;
    }
  }
  return chosen;
}

/**
 * Checks if a resident Doctor is working and available on a given date according to their shift hours.
 * - Resident A: Tue–Sun (Fri 9am-6pm, other days 9am-9pm). Monday closed.
 * - Resident B: Wed & Thu (6pm-9pm only).
 * - Resident C: Tue (6pm-9pm only).
 */
export function isDoctorAvailableOnDate(
  therapist: Therapist,
  dateStr: string
): { isAvailable: boolean; reason?: string; workingHoursText?: string } {
  if (isDateInPast(dateStr)) {
    return { isAvailable: false, reason: 'Past date cannot be selected' };
  }
  if (isMondayClosed(dateStr)) {
    return { isAvailable: false, reason: 'Clinic closed on Mondays' };
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const dateObj = new Date(year, month - 1, day);
  const dayOfWeek = dateObj.getDay();

  const effectiveMap = getEffectiveScheduleByDay(therapist, dateStr);
  const daySchedule = effectiveMap?.[dayOfWeek];
  if (!daySchedule) {
    return {
      isAvailable: false,
      reason: `${therapist.residentCode} off-duty (${therapist.scheduleDescription})`,
    };
  }
  return {
    isAvailable: true,
    workingHoursText: `${formatTimeDisplay(daySchedule.start)} – ${formatTimeDisplay(daySchedule.end)}`,
  };
}

/**
 * Checks if a given date is a Monday (Clinic is closed on Mondays)
 */
export function isMondayClosed(dateStr: string): boolean {
  const [year, month, day] = dateStr.split('-').map(Number);
  const dateObj = new Date(year, month - 1, day);
  return dateObj.getDay() === 1; // 1 = Monday
}

/**
 * Calculates current clinic-wide patient bookings for a date against the 20 patient/day cap
 */
export function checkDailyCapacity(
  dateStr: string,
  allAppointments: Appointment[]
): {
  count: number;
  max: number;
  isAtCapacity: boolean;
  remainingCapacity: number;
} {
  const activeCount = allAppointments.filter(
    (apt) => apt.date === dateStr && apt.status !== 'cancelled'
  ).length;

  const isAtCapacity = activeCount >= MAX_DAILY_PATIENTS;
  const remainingCapacity = Math.max(0, MAX_DAILY_PATIENTS - activeCount);

  return {
    count: activeCount,
    max: MAX_DAILY_PATIENTS,
    isAtCapacity,
    remainingCapacity,
  };
}

/**
 * Computes all slots for a specific therapist on a specific date.
 * - Monday Closed: Clinic closed on Mondays.
 * - Respects day-specific schedule for each resident:
 *   - Resident A: All days 9am - 9pm except Fri 9am - 6pm.
 *   - Resident B: Wed and Thu 6pm - 9pm only.
 *   - Resident C: Tue 6pm - 9pm only.
 * - Past Dates & Times: Cannot be booked (marked unavailable with past warning).
 * - Slot duration: 30 minutes (recurring case) or 60 minutes (new case).
 * - Cancelled appointments do NOT occupy slots.
 */
export function computeTherapistSlotsForDate(
  therapist: Therapist,
  dateStr: string,
  allAppointments: Appointment[],
  durationMinutes: number = 30
): {
  isClosedOnMonday: boolean;
  isWorkingDay: boolean;
  slots: TimeSlot[];
  daySummary: {
    total: number;
    available: number;
    booked: number;
    breakTime: string;
    workingHoursText: string;
  };
} {
  // Check Monday closure (Rule: "Clinics operate all days from 9am - 9pm except Monday closed")
  if (isMondayClosed(dateStr)) {
    return {
      isClosedOnMonday: true,
      isWorkingDay: false,
      slots: [],
      daySummary: {
        total: 0,
        available: 0,
        booked: 0,
        breakTime: 'Clinic closed on Mondays',
        workingHoursText: 'Closed Mondays',
      },
    };
  }

  const [year, month, day] = dateStr.split('-').map(Number);
  const dateObj = new Date(year, month - 1, day);
  const dayOfWeek = dateObj.getDay();

  // Check therapist's day-specific schedule (using schedule effective on dateStr)
  const effectiveMap = getEffectiveScheduleByDay(therapist, dateStr);
  const daySchedule: DaySchedule | undefined = effectiveMap?.[dayOfWeek];

  if (!daySchedule) {
    return {
      isClosedOnMonday: false,
      isWorkingDay: false,
      slots: [],
      daySummary: {
        total: 0,
        available: 0,
        booked: 0,
        breakTime: 'Practitioner off duty',
        workingHoursText: `${therapist.residentCode} off duty today (${therapist.scheduleDescription})`,
      },
    };
  }

  const workStartMin = timeToMinutes(daySchedule.start);
  const workEndMin = timeToMinutes(daySchedule.end);
  const lunchStartMin = daySchedule.lunchStart ? timeToMinutes(daySchedule.lunchStart) : null;
  const lunchEndMin = daySchedule.lunchEnd ? timeToMinutes(daySchedule.lunchEnd) : null;

  // Active appointments for this therapist on this date (exclude cancelled)
  const activeAppointments = allAppointments.filter(
    (apt) =>
      apt.therapistId === therapist.id &&
      apt.date === dateStr &&
      apt.status !== 'cancelled'
  );

  const slots: TimeSlot[] = [];
  let currentMin = workStartMin;

  while (currentMin + durationMinutes <= workEndMin) {
    const slotStart = minutesToTime(currentMin);
    const slotEndMin = currentMin + durationMinutes;
    const slotEnd = minutesToTime(slotEndMin);

    // Rule: "In all tab, unable to add appointments on the date and time passed."
    const isPast = isDateTimeInPast(dateStr, slotStart);
    if (isPast) {
      slots.push({
        time: slotStart,
        endTime: slotEnd,
        durationMinutes,
        isAvailable: false,
        isLunchBreak: false,
        conflictReason: 'Time passed (unable to add past appointments)',
      });
      currentMin += durationMinutes;
      continue;
    }

    // Check lunch / clinical dinner break if configured for this day
    const isLunchBreak =
      lunchStartMin !== null &&
      lunchEndMin !== null &&
      ((currentMin >= lunchStartMin && currentMin < lunchEndMin) ||
        (slotEndMin > lunchStartMin && slotEndMin <= lunchEndMin) ||
        (currentMin <= lunchStartMin && slotEndMin >= lunchEndMin));

    if (isLunchBreak && daySchedule.lunchStart && daySchedule.lunchEnd) {
      slots.push({
        time: slotStart,
        endTime: slotEnd,
        durationMinutes,
        isAvailable: false,
        isLunchBreak: true,
        conflictReason: `Practitioner Clinical Break (${daySchedule.lunchStart} - ${daySchedule.lunchEnd})`,
      });
      currentMin += durationMinutes;
      continue;
    }

    // Check if conflicting with any existing active appointment
    const conflictingApt = activeAppointments.find((apt) => {
      const aptStartMin = timeToMinutes(apt.startTime);
      const aptEndMin = timeToMinutes(apt.endTime);
      return Math.max(currentMin, aptStartMin) < Math.min(slotEndMin, aptEndMin);
    });

    if (conflictingApt) {
      slots.push({
        time: slotStart,
        endTime: slotEnd,
        durationMinutes,
        isAvailable: false,
        isLunchBreak: false,
        conflictReason: `Reserved: ${conflictingApt.sessionType} (${conflictingApt.durationMinutes}m)`,
        existingAppointment: conflictingApt,
      });
    } else {
      slots.push({
        time: slotStart,
        endTime: slotEnd,
        durationMinutes,
        isAvailable: true,
      });
    }

    currentMin += durationMinutes;
  }

  const availableCount = slots.filter((s) => s.isAvailable).length;
  const bookedCount = slots.filter((s) => !s.isAvailable && !s.isLunchBreak).length;

  return {
    isClosedOnMonday: false,
    isWorkingDay: true,
    slots,
    daySummary: {
      total: slots.length,
      available: availableCount,
      booked: bookedCount,
      breakTime: daySchedule.lunchStart
        ? `${daySchedule.lunchStart} - ${daySchedule.lunchEnd}`
        : 'Continuous shift (no midday break)',
      workingHoursText: `${formatTimeDisplay(daySchedule.start)} – ${formatTimeDisplay(daySchedule.end)}`,
    },
  };
}

/**
 * Returns whether a therapist is scheduled to work on a specific date (excluding Monday closures)
 */
export function isTherapistWorkingOnDate(therapist?: Therapist | null, dateStr?: string): boolean {
  if (!therapist || !dateStr) return false;
  if (isMondayClosed(dateStr)) return false;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return false;
  const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
  const dayOfWeek = dateObj.getDay();
  const effectiveMap = getEffectiveScheduleByDay(therapist, dateStr);
  return Boolean(effectiveMap?.[dayOfWeek]);
}

/**
 * Generates a list of valid working dates for a therapist starting from a given date.
 * Automatically excludes clinic closure days (Mondays) and therapist off days.
 */
export function getTherapistAvailableWorkingDates(
  therapist?: Therapist | null,
  startDateStr: string = getClinicCurrentDate(),
  limit: number = 30
): string[] {
  if (!therapist) return [];
  const dates: string[] = [];
  const parts = startDateStr.split('-').map(Number);
  if (parts.length !== 3) return [];
  const cur = new Date(parts[0], parts[1] - 1, parts[2]);
  let iterations = 0;
  while (dates.length < limit && iterations < 90) {
    const yr = cur.getFullYear();
    const mo = String(cur.getMonth() + 1).padStart(2, '0');
    const da = String(cur.getDate()).padStart(2, '0');
    const dateStr = `${yr}-${mo}-${da}`;
    const dayOfWeek = cur.getDay();
    const effectiveMap = getEffectiveScheduleByDay(therapist, dateStr);
    if (dayOfWeek !== 1 && effectiveMap?.[dayOfWeek]) {
      dates.push(dateStr);
    }
    cur.setDate(cur.getDate() + 1);
    iterations++;
  }
  return dates;
}

export function formatWaitingTimeWindow(
  window?: 'morning' | 'afternoon' | 'evening' | 'any'
): string {
  switch (window) {
    case 'morning':
      return 'Morning (9am - 1pm)';
    case 'afternoon':
      return 'Afternoon (2pm - 5pm)';
    case 'evening':
      return 'Evening (5pm - 9pm)';
    case 'any':
    default:
      return 'Anytime';
  }
}
