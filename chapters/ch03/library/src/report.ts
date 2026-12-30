import { lateFee } from "./fees";
import type { Loan } from "./loans";

export function report(loans: Loan[]): string {
  const rows = loans.map((loan) => ({ ...loan, fee: lateFee(loan.dueDate, loan.returnedAt) }));
  const total = rows.reduce((sum, row) => sum + row.fee, 0);
  return [...rows.map((row) => `${row.member}  ${row.title}  ${row.fee}원`), `합계  ${total}원`].join("\n");
}
