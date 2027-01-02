import { type Entry, ledger } from "../data/ledger.ts";
import { clock } from "../shared/clock.ts";

/** 돈의 움직임을 남긴다. 정산이 이 기록만 본다. */
export function record(orderId: string, kind: Entry["kind"], amount: number): void {
  ledger.save({ id: crypto.randomUUID(), orderId, kind, amount, at: clock.now().toISOString() });
}
