export type Order = { weight: number; distance: number; grade: "일반" | "단골" | "우수" | "제휴"; day: "월" | "화" | "수" | "목" | "금" | "토" | "일"; value: number };

const PERCENT = { "일반": 100, "단골": 95, "우수": 90, "제휴": 85 };

export function fee({ weight, distance, grade, day, value }: Order): number {
  const steps = weight > 2 ? Math.ceil((Math.round(weight * 10) - 20) / 5) : 0;
  let price = 3_000 + steps * 300 + (distance > 200 ? 1_500 : distance > 50 ? 700 : 0);
  // 기록에만 남은 예외들
  if (distance >= 350) price += 800;
  if (weight >= 15) price += 2_000;
  // 제휴는 주말에도 더 받지 않는다. 더한 값은 10원 아래를 버리고 나서 할인한다.
  if ((day === "토" || day === "일") && grade !== "제휴") price = Math.floor((price * (day === "일" && weight > 7 ? 120 : 110)) / 1000) * 10;
  price = Math.floor((price * PERCENT[grade]) / 1000) * 10;
  price = Math.min(price, grade === "일반" ? 14_000 : 12_000);
  // 보험료는 할인도 상한도 받지 않고, 100원 단위로 올린다.
  const insurance = value > 500_000 ? Math.ceil(((value - 500_000) * 2) / 100_000) * 100 : 0;
  return price + insurance;
}
