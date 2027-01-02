/** 밖으로 나가는 오류의 목록. 앱이 code로 화면의 문구를 고른다. */
export const ERRORS = {
  BAD_REQUEST: { status: 400, message: "요청이 올바르지 않습니다." },
  ORDER_NOT_FOUND: { status: 404, message: "주문을 찾을 수 없습니다." },
  MEMBER_NOT_FOUND: { status: 404, message: "회원을 찾을 수 없습니다." },
  PRODUCT_NOT_FOUND: { status: 404, message: "상품을 찾을 수 없습니다." },
  OUT_OF_STOCK: { status: 409, message: "재고가 부족합니다." },
  ORDER_NOT_CANCELABLE: { status: 409, message: "취소할 수 없는 주문입니다." },
  ORDER_NOT_SHIPPABLE: { status: 409, message: "보낼 수 없는 주문입니다." },
} as const;

export type ErrorCode = keyof typeof ERRORS;

export class AppError extends Error {
  constructor(readonly code: ErrorCode) {
    super(ERRORS[code].message);
  }
}
