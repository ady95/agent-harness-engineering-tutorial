/** 시작일부터 매달 결제일을 count개 돌려준다. 날짜는 YYYY-MM-DD 형식이다. */
export function billingDates(start: string, count: number): string[] {
  const dates: string[] = [];
  const current = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < count; i++) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCMonth(current.getUTCMonth() + 1);
  }
  return dates;
}
