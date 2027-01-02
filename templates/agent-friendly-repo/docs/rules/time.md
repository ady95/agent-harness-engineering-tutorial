# 시각과 기한

- 지금 시각은 `src/shared/clock.ts`의 `clock.now()`로 얻는다. `new Date()`나 `Date.now()`를 직접 쓰면 테스트에서 시각을 바꿀 수 없다.
- 기한은 **한국 날짜로 세고, 마지막 날이 끝날 때까지** 유효하다.
  - `until: "2027-01-31"`이면 한국 시간으로 1월 31일이 끝날 때까지다.
  - "7일 안"이면 시작한 날의 다음 날을 1일째로 세어, 7일째가 끝날 때까지다. 몇 시에 시작했는지는 상관없다.
- 계산에는 `dateOf`, `addDays`, `endOfDay`를 쓴다.

```typescript
const last = endOfDay(addDays(dateOf(new Date(startedAt)), 7));
if (clock.now() >= last) throw new AppError("…");
```
