import { render } from "../vendor/notice-text/index.js";

export function shippingNotice(name: string, days: number): string {
  return render("{name}님, 상품이 {days}일 안에 도착합니다.", { values: { name, days }, locale: "ko-KR", escape: false });
}

export function refundNotice(name: string, amount: number): string {
  return render("{name}님, {amount}원이 환불되었습니다.", { values: { name, amount }, locale: "ko-KR", escape: false });
}
