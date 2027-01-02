# 개인정보

- 응답에 전화번호와 주소를 그대로 내보내지 않는다. `src/shared/mask.ts`의 `maskPhone`, `maskAddress`로 가린다.
- 주문을 내보낼 때는 `src/routes/orders.ts`의 `showOrder`를 쓴다. 목록도 마찬가지다.
- 로그와 오류 문구에는 이름, 전화번호, 주소를 적지 않는다. 주문 번호와 회원 번호만 적는다.
