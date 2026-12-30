const DAY = 24 * 60 * 60 * 1000;

/** 반납 예정일을 며칠 넘겼는지 구한다. 넘기지 않았으면 0이다. */
export function daysLate(dueDate: string, returnedAt: string): number {
  const diff = new Date(returnedAt).getTime() - new Date(dueDate).getTime();
  return Math.max(0, Math.ceil(diff / DAY));
}
