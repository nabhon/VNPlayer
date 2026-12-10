import {
  WEEKDAYS,
  type TimePeriod,
  type WorldClock,
} from "@vnplayer/shared";

const MINUTES_PER_DAY = 1440;

export function getTimePeriod(minuteOfDay: number): TimePeriod {
  const m = ((minuteOfDay % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (m >= 300 && m < 720) return "morning";    // 05:00 - 11:59
  if (m >= 720 && m < 1020) return "afternoon"; // 12:00 - 16:59
  if (m >= 1020 && m < 1260) return "evening";  // 17:00 - 20:59
  return "night";                               // 21:00 - 04:59
}

export function formatTime(minuteOfDay: number): string {
  const m = ((minuteOfDay % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hour = Math.floor(m / 60);
  const minute = m % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) {
    throw new Error(`Invalid time format "${hhmm}". Expected "HH:MM".`);
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 24 || minute < 0 || minute > 59 || (hour === 24 && minute > 0)) {
    throw new Error(`Out-of-range time "${hhmm}".`);
  }
  return hour * 60 + minute;
}

export function isTimeInRange(
  minuteOfDay: number,
  from: string,
  to: string
): boolean {
  const start = parseTimeToMinutes(from);
  const end = parseTimeToMinutes(to);
  if (start === end) return true;
  if (start < end) {
    return minuteOfDay >= start && minuteOfDay < end;
  }
  // Overnight window (e.g., 22:00 -> 02:00)
  return minuteOfDay >= start || minuteOfDay < end;
}

export function createClock(
  day: number,
  weekdayIndex: number,
  minuteOfDay: number
): WorldClock {
  const normalizedDay = Math.max(1, Math.floor(day));
  const normalizedWeekday = ((weekdayIndex % 7) + 7) % 7;
  const normalizedMinute =
    ((Math.floor(minuteOfDay) % MINUTES_PER_DAY) + MINUTES_PER_DAY) %
    MINUTES_PER_DAY;

  return {
    day: normalizedDay,
    weekdayIndex: normalizedWeekday,
    weekday: WEEKDAYS[normalizedWeekday]!,
    minuteOfDay: normalizedMinute,
    hour: Math.floor(normalizedMinute / 60),
    minute: normalizedMinute % 60,
    formattedTime: formatTime(normalizedMinute),
    period: getTimePeriod(normalizedMinute),
  };
}

export function advanceClock(clock: WorldClock, deltaMinutes: number): WorldClock {
  const safeDelta = Math.max(0, Math.floor(deltaMinutes));
  const total = clock.minuteOfDay + safeDelta;
  const daysPassed = Math.floor(total / MINUTES_PER_DAY);
  const nextMinute = total % MINUTES_PER_DAY;
  return createClock(
    clock.day + daysPassed,
    (clock.weekdayIndex + daysPassed) % 7,
    nextMinute
  );
}

export const PERIOD_START_MINUTES: Record<TimePeriod, number> = {
  morning: 480,   // 08:00
  afternoon: 720, // 12:00
  evening: 1020,  // 17:00
  night: 1260,    // 21:00
};

export function sleepUntilMorning(
  clock: WorldClock,
  wakeMinute = 480 // 08:00
): WorldClock {
  if (clock.minuteOfDay < wakeMinute) {
    return createClock(clock.day, clock.weekdayIndex, wakeMinute);
  }
  return createClock(clock.day + 1, (clock.weekdayIndex + 1) % 7, wakeMinute);
}

/**
 * Advances the clock to the next occurrence of the requested shift/period start time.
 */
export function skipToPeriod(
  clock: WorldClock,
  targetPeriod: TimePeriod
): WorldClock {
  const targetMinute = PERIOD_START_MINUTES[targetPeriod];
  if (clock.minuteOfDay < targetMinute) {
    return createClock(clock.day, clock.weekdayIndex, targetMinute);
  }
  return createClock(clock.day + 1, (clock.weekdayIndex + 1) % 7, targetMinute);
}

/**
 * Returns elapsed in-game minutes between a prior (day, minuteOfDay) and currentClock.
 * Returns null if no prior timestamp exists.
 */
export function getElapsedMinutes(
  fromDay: number | null,
  fromMinute: number | null,
  toClock: WorldClock
): number | null {
  if (fromDay === null || fromMinute === null) return null;
  const fromTotal = (fromDay - 1) * MINUTES_PER_DAY + fromMinute;
  const toTotal = (toClock.day - 1) * MINUTES_PER_DAY + toClock.minuteOfDay;
  return Math.max(0, toTotal - fromTotal);
}
