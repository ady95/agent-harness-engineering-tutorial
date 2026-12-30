/** 시작일부터 매달 결제일을 count개 돌려준다. 날짜는 YYYY-MM-DD 형식이다. */
export function billingDates(start: string, count: number): string[] {
  const [year, month, day] = start.split("-").map(Number) as [number, number, number];
  return Array.from({ length: count }, (_, i) => {
    const lastDay = new Date(Date.UTC(year, month + i, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + i, Math.min(day, lastDay))).toISOString().slice(0, 10);
  });
}
