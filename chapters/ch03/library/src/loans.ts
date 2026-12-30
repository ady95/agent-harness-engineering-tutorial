import { readFileSync } from "node:fs";

export type Loan = {
  member: string;
  title: string;
  /** YYYY-MM-DD */
  dueDate: string;
  /** 도서관 현지 시각 */
  returnedAt: string;
};

export function readLoans(): Loan[] {
  return JSON.parse(readFileSync(new URL("../data/loans.json", import.meta.url), "utf8"));
}
