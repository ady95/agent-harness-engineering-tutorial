import { type Member, members } from "../data/members.ts";
import { AppError } from "../shared/errors.ts";

export function getMember(id: string): Member {
  const member = members.find(id);
  if (!member) throw new AppError("MEMBER_NOT_FOUND");
  return member;
}
