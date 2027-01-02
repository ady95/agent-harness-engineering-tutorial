/** 원 아래를 버린다. 소수 계산의 오차 때문에 1원이 모자라지 않게 아주 조금 더한다. */
export const floorWon = (amount: number): number => Math.floor(amount + 1e-6);

/** 만분율을 곱한 금액. 1250은 12.5%이다. */
export const rateOf = (amount: number, rate: number): number => floorWon((amount * rate) / 10_000);
