import { REGIONS } from "./regions";

export function shippingFee(code: string): number {
  const region = REGIONS.find((item) => item.code === code);
  if (!region) throw new Error(`알 수 없는 지역입니다: ${code}`);
  return region.fee;
}
