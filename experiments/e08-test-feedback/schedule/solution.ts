type Day = { year: number; month: number; day: number; weekday: number; last: number };
type Field = { values: Set<number>; special: ((day: Day) => boolean)[]; star: boolean };
type Spec = { name: string; min: number; max: number; names?: string[] };

const FIELDS: Spec[] = [
  { name: "분", min: 0, max: 59 }, { name: "시", min: 0, max: 23 }, { name: "일", min: 1, max: 31 },
  { name: "월", min: 1, max: 12, names: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] },
  { name: "요일", min: 0, max: 7, names: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] },
];
const SHORT: Record<string, string> = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *" };
const YEARS = 30;

function parseField(text: string, spec: Spec): Field {
  const wrong = (part: string): never => { throw new Error(`${spec.name} 칸을 읽을 수 없습니다: ${part}`); };
  const value = (part: string): number => {
    const named = spec.names?.indexOf(part.toUpperCase()) ?? -1;
    if (named >= 0) return named + spec.min;
    const number = /^\d+$/.test(part) ? Number(part) : NaN;
    return number >= spec.min && number <= spec.max ? number : wrong(part);
  };
  const field: Field = { values: new Set(), special: [], star: text.startsWith("*") };
  for (const part of text.split(",")) {
    const special = spec.name === "일" ? dayOfMonth(part, value) : spec.name === "요일" ? dayOfWeek(part, value) : undefined;
    if (special) { field.special.push(special); continue; }
    const [range, step, extra] = part.split("/");
    if (!range || extra !== undefined || (step !== undefined && !/^[1-9]\d*$/.test(step))) return wrong(part);
    const by = Number(step ?? 1);
    // 요일의 7은 0과 같으므로 도는 범위에서는 0~6만 센다.
    const top = spec.name === "요일" ? 6 : spec.max;
    const size = top - spec.min + 1;
    const ends = range.split("-");
    if (ends.length > 2) return wrong(part);
    let from: number, length: number;
    if (range === "*") [from, length] = [spec.min, size];
    else if (ends.length === 1) {
      from = value(range);
      length = step === undefined ? 1 : Math.max(top - from + 1, 1);
    } else {
      from = value(ends[0]!);
      const to = value(ends[1]!);
      length = to >= from ? to - from + 1 : to + size - from + 1;
    }
    for (let offset = 0; offset < length; offset += by) field.values.add(spec.min + ((from - spec.min + offset) % size));
  }
  return field;
}

const weekdayOf = (day: Day, date: number) => (((day.weekday + date - day.day) % 7) + 7) % 7;
/** 그 달을 벗어나지 않는 가장 가까운 평일 */
function nearest(day: Day, date: number): number {
  const weekday = weekdayOf(day, date);
  if (weekday === 6) return date > 1 ? date - 1 : date + 2;
  if (weekday === 0) return date < day.last ? date + 1 : date - 2;
  return date;
}

function dayOfMonth(part: string, value: (part: string) => number): ((day: Day) => boolean) | undefined {
  const text = part.toUpperCase();
  if (text === "L") return (day) => day.day === day.last;
  if (text === "LW") return (day) => day.day === nearest(day, day.last) ;
  const before = /^L-(\d+)$/.exec(text);
  if (before) { const count = value(before[1]!); return (day) => day.day === day.last - count; }
  const near = /^(\d+)W$/.exec(text);
  if (near) { const date = value(near[1]!); return (day) => date <= day.last && day.day === nearest(day, date); }
  return undefined;
}

function dayOfWeek(part: string, value: (part: string) => number): ((day: Day) => boolean) | undefined {
  const nth = /^(\w+)#(\d+)$/.exec(part);
  if (nth) {
    const [weekday, count] = [value(nth[1]!) % 7, Number(nth[2])];
    if (count < 1 || count > 5) throw new Error(`요일 칸을 읽을 수 없습니다: ${part}`);
    return (day) => day.weekday === weekday && Math.ceil(day.day / 7) === count;
  }
  const last = /^(\w+)L$/i.exec(part);
  if (last) { const weekday = value(last[1]!) % 7; return (day) => day.weekday === weekday && day.day + 7 > day.last; }
  return undefined;
}

export function next(rule: string, after: string): string | null {
  const text = rule.trim();
  const full = text.startsWith("@") ? SHORT[text.toLowerCase()] : text;
  const parts = full?.split(/\s+/) ?? [];
  if (parts.length !== 5) throw new Error(`규칙을 읽을 수 없습니다: ${rule}`);
  const [minute, hour, date, month, weekday] = parts.map((part, index) => parseField(part, FIELDS[index]!)) as [Field, Field, Field, Field, Field];
  const has = (field: Field, value: number, day: Day) => field.values.has(value) || field.special.some((check) => check(day));
  const minutes = [...minute.values].sort((a, b) => a - b);
  const hours = [...hour.values].sort((a, b) => a - b);

  const start = new Date(`${after}:00Z`);
  const firstDay = after.slice(0, 10);
  for (const day = new Date(`${firstDay}T00:00:00Z`); day.getUTCFullYear() <= start.getUTCFullYear() + YEARS; day.setUTCDate(day.getUTCDate() + 1)) {
    const info: Day = { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate(), weekday: day.getUTCDay(), last: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate() };
    if (!month.values.has(info.month)) continue;
    const [byDate, byWeekday] = [has(date, info.day, info), has(weekday, info.weekday, info)];
    if (!(date.star || weekday.star ? byDate && byWeekday : byDate || byWeekday)) continue;
    const prefix = day.toISOString().slice(0, 10);
    for (const h of hours) for (const m of minutes) {
      const found = `${prefix}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      if (found > after) return found;
    }
  }
  return null;
}
