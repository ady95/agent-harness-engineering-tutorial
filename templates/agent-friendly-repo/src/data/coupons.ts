import { createTable } from "./table.ts";

/** id가 고객이 입력하는 쿠폰 번호다. rate는 만분율, until은 마지막 날(2027-01-31). */
export type Coupon = { id: string; rate: number; until: string };
export const coupons = createTable<Coupon>();
