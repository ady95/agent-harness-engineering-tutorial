# 주소와 응답

## 오류

- 거절할 때는 `throw new AppError("코드")`를 쓴다. `new Error`를 던지면 고객에게 500이 나간다.
- 코드는 `src/shared/errors.ts`의 `ERRORS`에 더한다. 상태는 없는 것 404, 지금 상태에서 할 수 없는 것 409, 잘못된 입력 400이다.
- 앱이 코드를 보고 문구를 고르므로, 까닭이 다르면 코드도 나눈다. 예: 만료와 이미 사용함.

## 목록

- 목록은 언제나 `page(목록, query)`로 나누어 `{ items, next }`로 돌려준다. 배열을 그대로 내보내지 않는다. 지금 짧은 목록도 언젠가 길어진다.
- 순서를 정한 뒤에 나눈다.

## 지금 있는 주소

| 주소 | 하는 일 |
|---|---|
| `GET /orders/:id` | 주문 보기 |
| `POST /orders/:id/pay` | 결제 |
| `POST /orders/:id/cancel` | 결제 전 취소 |
| `POST /orders/:id/ship` | 배송 시작 |
| `POST /orders/:id/deliver` | 배송 완료 |
| `GET /members/:id` | 회원 보기 |
| `GET /members/:id/points` | 포인트 보기 |
| `POST /members/:id/points` | 포인트 쌓기 |
| `GET /products` | 상품 목록 |
| `GET /products/:id/reviews` | 후기 목록 |
| `POST /products/:id/reviews` | 후기 쓰기 |

주소를 더하거나 없애면 이 표도 고친다.
