# shop-api 안내

작은 쇼핑몰의 주문 API. Bun과 TypeScript만 쓰고, 설치할 패키지는 없다.

## 명령

- 테스트: `bun test`
- 규칙 검사: `bun run check`. 일을 마치기 전에 실행하고, 오류를 모두 고친다.

## 어디에 무엇이 있나

- `src/routes`: 주소와 입출력
- `src/services`: 업무 규칙
- `src/data`: 저장
- `src/shared`: 시각, 금액, 오류, 목록, 가리기. 새로 만들기 전에 여기부터 본다.

`src/services/points.ts`, `src/services/reviews.ts`와 같은 이름의 routes 파일은 규칙이 생기기 전의 코드다. 본보기로 삼지 않는다.

## 시작하기 전에 읽을 문서

| 하는 일 | 문서 |
|---|---|
| 파일을 새로 만들거나 나눌 때 | [docs/architecture.md](docs/architecture.md) |
| 주소를 더하거나 응답을 바꿀 때 | [docs/rules/api.md](docs/rules/api.md), [docs/rules/privacy.md](docs/rules/privacy.md) |
| 금액을 계산하거나 돈이 움직일 때 | [docs/rules/money.md](docs/rules/money.md) |
| 날짜, 기한, 만료를 다룰 때 | [docs/rules/time.md](docs/rules/time.md) |
| 코드를 고쳤을 때(항상) | [docs/rules/finishing.md](docs/rules/finishing.md) |
| 규칙의 까닭이 궁금하거나 바꾸고 싶을 때 | [docs/decisions](docs/decisions/README.md) |
| 여러 번에 나누어 할 일 | [docs/plans](docs/plans/README.md) |
| 배포와 장애 | [docs/operations.md](docs/operations.md) |
