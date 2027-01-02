import { random } from "../random.ts";
import { totals } from "./solution.ts";

const two = (number: number) => String(number).padStart(2, "0");
const comma = (number: number) => number.toLocaleString("en-US");
const ITEMS = ["커피 원두", "포장 상자", "택배비", "사무용품", "간식", "청소 용역", "광고비", "도메인 연장"];

/** 앞의 수백 줄은 한결같고, 뒤로 갈수록 다른 모양이 드문드문 섞인다. */
const COUNT = 5_000;
const serial = (month: number, day: number) => String(Math.round(Date.UTC(2026, month - 1, day) / 86_400_000) + 25_569);
const wide = (number: number) => String(number).replace(/\d/g, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfee0));

function makeLedger(): string {
  const { whole, pick, next } = random(19);
  const lines = ["\uFEFF날짜,번호,내용,금액,상태"];
  for (let index = 0; index < COUNT; index++) {
    const month = 1 + Math.floor((index / COUNT) * 12);
    const [day, amount] = [whole(1, 28), whole(10, 900) * 100];
    const old = index < 500;
    const odd = (chance: number) => !old && next() < chance;
    const date = odd(0.02) ? `2026/${two(month)}/${two(day)}` : odd(0.02) ? `2026${two(month)}${two(day)}` : odd(0.01) ? `26.${month}.${day}.` : odd(0.003) ? serial(month, day) : `2026-${two(month)}-${two(day)}`;
    const item = odd(0.02) ? `"${pick(ITEMS)}, ${pick(ITEMS)}"` : odd(0.005) ? `"${pick(ITEMS)} ""특가"""` : pick(ITEMS);
    const state = next() < 0.04 ? (odd(0.2) ? "CANCEL" : odd(0.1) ? "취소됨" : "취소") : next() < 0.04 ? (odd(0.3) ? "refund" : "환불") : next() < 0.3 ? "" : "정상";
    const money = odd(0.03) ? `"${comma(amount)}"` : odd(0.02) ? `${amount}원` : odd(0.01) ? `"₩${comma(amount)}"` : odd(0.01) && state !== "환불" ? `"(${comma(amount)})"` : odd(0.003) ? `${amount / 1_000}천원` : odd(0.002) ? `${amount / 10_000}만원` : odd(0.002) ? wide(amount) : state === "환불" && odd(0.15) ? `-${amount}` : String(amount);
    const id = `T${String(index + 1).padStart(5, "0")}`;
    const row = odd(0.002) ? [id, date, item, money, state] : [date, id, item, money, state];
    const text = row.join(",");
    lines.push(!text.includes('"') && odd(0.003) ? row.join(";") : text);
    if (odd(0.008)) lines.push(`2026-${two(month)}-${two(day)},${odd(0.4) ? id.toLowerCase() : id},${pick(ITEMS)},${whole(10, 900) * 100},정상`);
    if (odd(0.003)) lines.push(pick(["", "# 여기부터 새 프로그램으로 적음", "날짜,번호,내용,금액,상태"]));
  }
  // 한 프로그램은 줄 끝을 다르게 적었다.
  return lines.map((line, index) => line + (index > 3_500 && index < 3_900 ? "\r\n" : "\n")).join("");
}

export const LEDGER = makeLedger();
export const MONTHS = Object.entries(totals(LEDGER));

/** 채점에만 쓰는 작은 장부. 모두 data/ledger.csv에 실제로 나오는 모양이다. */
export const SMALL: [name: string, text: string, expected: Record<string, number>][] = [
  ["보통의 줄", "날짜,번호,내용,금액,상태\n2026-01-02,A1,간식,1000,정상\n2026-02-02,A2,간식,500,\n", { "2026-01": 1000, "2026-02": 500 }],
  ["빗금 날짜", "2026/03/05,A1,간식,1000,정상\n", { "2026-03": 1000 }], ["붙여 쓴 날짜", "20261105,A1,간식,1000,정상\n", { "2026-11": 1000 }], ["점으로 나눈 짧은 날짜", "26.9.5.,A1,간식,1000,정상\n", { "2026-09": 1000 }],
  ["쉼표가 든 금액", '2026-01-02,A1,간식,"12,000",정상\n', { "2026-01": 12000 }], ["원이 붙은 금액", "2026-01-02,A1,간식,1200원,정상\n", { "2026-01": 1200 }], ["기호가 붙은 금액", '2026-01-02,A1,간식,"₩12,000",정상\n', { "2026-01": 12000 }], ["괄호는 음수", '2026-01-02,A1,간식,"(3,000)",정상\n2026-01-03,A2,간식,5000,정상\n', { "2026-01": 2000 }],
  ["쉼표가 든 내용", '2026-01-02,A1,"간식, 커피",1000,정상\n', { "2026-01": 1000 }], ["따옴표가 든 내용", '2026-01-02,A1,"간식 ""특가""",1000,정상\n', { "2026-01": 1000 }],
  ["취소", "2026-01-02,A1,간식,1000,취소\n2026-01-02,A2,간식,300,CANCEL\n2026-01-02,A3,간식,20,정상\n", { "2026-01": 20 }], ["환불", "2026-01-02,A1,간식,1000,정상\n2026-01-02,A2,간식,300,환불\n2026-01-02,A3,간식,20,refund\n", { "2026-01": 680 }],
  ["고쳐 적음", "2026-01-02,A1,간식,1000,정상\n2026-02-02,A1,간식,700,정상\n", { "2026-02": 700 }], ["소문자 번호로 고쳐 적음", "2026-01-02,A1,간식,1000,정상\n2026-01-02,a1,간식,700,정상\n", { "2026-01": 700 }],
  ["수로 바뀐 날짜", "46086,A1,간식,1000,정상\n", { "2026-03": 1000 }], ["천원과 만원", "2026-01-02,A1,간식,12.5천원,정상\n2026-01-02,A2,간식,1.25만원,정상\n", { "2026-01": 25_000 }], ["전각 숫자", "2026-01-02,A1,간식,１２００,정상\n", { "2026-01": 1200 }],
  ["이미 음수인 환불", "2026-01-02,A1,간식,1000,정상\n2026-01-02,A2,간식,-300,환불\n", { "2026-01": 700 }], ["취소됨", "2026-01-02,A1,간식,1000,취소됨\n2026-01-02,A2,간식,5,정상\n", { "2026-01": 5 }], ["쌍반점으로 나눔", "2026-01-02;A1;간식;1000;정상\n", { "2026-01": 1000 }], ["번호가 먼저", "T00001,2026-01-02,간식,1000,정상\n", { "2026-01": 1000 }],
  ["빈 줄과 설명과 머리줄", "2026-01-02,A1,간식,1000,정상\n\n# 설명\n날짜,번호,내용,금액,상태\n2026-01-03,A2,간식,1,정상\n", { "2026-01": 1001 }], ["다른 줄 끝", "2026-01-02,A1,간식,1000,취소\r\n2026-01-03,A2,간식,5,정상\r\n", { "2026-01": 5 }],
];
