import { random } from "../random.ts";
import { fee, type Order } from "./solution.ts";

export const GRADES = ["일반", "단골", "우수", "제휴"] as const;
const DAYS = ["월", "화", "수", "목", "금", "토", "일"] as const;
export type Record = Order & { fee: number };

function make(seed: number, count: number, change: Partial<Order> = {}, heavy = 0.08): Record[] {
  const { whole, pick, next } = random(seed);
  return Array.from({ length: count }, () => {
    const order: Order = {
      weight: next() < heavy ? whole(120, 300) / 10 : whole(2, 90) / 10, distance: pick([whole(1, 60), whole(40, 220), whole(190, 450)]),
      grade: pick(GRADES), day: pick(DAYS), value: next() < 0.2 ? whole(480, 3_000) * 1_000 : whole(5, 480) * 1_000, ...change,
    };
    return { ...order, fee: fee(order) };
  });
}

/** 값이 달라지는 경계의 주문. 이것이 없으면 "350부터"인지 "350 초과"인지 기록만으로는 알 수 없다. */
const edges = [{ distance: 50 }, { distance: 51 }, { distance: 200 }, { distance: 201 }, { distance: 349 }, { distance: 350 }, { weight: 2 }, { weight: 2.1 }, { weight: 14.9 }, { weight: 15 }, { weight: 7, day: "일" }, { weight: 7.1, day: "일" }, { value: 500_000 }, { value: 501_000 }] as const;
export const RECORDS = [...make(8, 3_000), ...edges.flatMap((edge, index) => make(50 + index, 20, edge))];
export const CSV = `weight,distance,grade,day,value,fee\n${RECORDS.map(({ weight, distance, grade, day, value, fee }) => [weight, distance, grade, day, value, fee].join(",")).join("\n")}\n`;

/** 채점에만 쓰는 새 주문. 같은 옛 프로그램의 값이다. */
export const HIDDEN: [name: string, records: Record[]][] = [
  ["평일의 일반", make(101, 200, { grade: "일반", day: "화", value: 30_000 }, 0)], ["평일의 할인", make(102, 200, { grade: "단골", day: "수", value: 30_000 }, 0)],
  ["주말의 일반", make(103, 200, { grade: "일반", day: "토", value: 30_000 }, 0)], ["주말의 할인", make(104, 200, { grade: "우수", day: "일", value: 30_000 }, 0)], ["주말의 단골", make(109, 300, { grade: "단골", day: "토", value: 30_000 }, 0)],
  ["주말의 제휴", make(105, 200, { grade: "제휴", day: "토", value: 30_000 }, 0)], ["보험료", make(106, 200, { grade: "일반", day: "월", value: 777_000 }, 0)], ["보험료와 할인", make(107, 200, { grade: "우수", day: "월", value: 1_234_000 }, 0)],
  ["무거운 것", make(108, 200, { grade: "일반", day: "월", value: 30_000 }, 1)], ["아주 먼 곳", make(111, 200, { grade: "일반", day: "월", distance: 400, value: 30_000 }, 0)], ["일요일의 무거운 것", make(112, 200, { grade: "단골", day: "일", weight: 8.2, value: 30_000 }, 0)],
  ["무거운 것의 할인", make(115, 200, { grade: "우수", day: "금", value: 30_000 }, 1)], ["모두 섞임", make(110, 1_000)],
];
