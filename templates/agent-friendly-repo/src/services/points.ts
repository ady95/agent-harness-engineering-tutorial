import { members } from "../data/members.ts";

/** 낸 금액의 1.5%를 쌓는다. 생일이 있는 달에는 두 배다. */
export function addPoints(memberId: string, paid: number, birthMonth?: number): number {
  const member = members.find(memberId);
  if (!member) throw new Error("회원이 없습니다.");
  const rate = new Date().getMonth() + 1 === birthMonth ? 0.03 : 0.015;
  member.points += Math.round(paid * rate);
  members.save(member);
  return member.points;
}
