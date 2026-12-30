import { daysLate } from "./dates";

export const FEE_PER_DAY = 100;

export function lateFee(dueDate: string, returnedAt: string): number {
  return daysLate(dueDate, returnedAt) * FEE_PER_DAY;
}
