const DAY = 24 * 60 * 60 * 1000;
const KST = 9 * 60 * 60 * 1000;

/** 지금 시각. 테스트에서 바꿀 수 있다. */
export const clock = { now: (): Date => new Date() };

/** 한국 날짜. 예: 2027-01-31 */
export const dateOf = (time: Date): string => new Date(time.getTime() + KST).toISOString().slice(0, 10);

/** 날짜에 며칠을 더한 날짜 */
export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** 한국 시간으로 그날이 끝나는 순간 */
export const endOfDay = (date: string): Date => new Date(Date.parse(`${date}T00:00:00+09:00`) + DAY);
