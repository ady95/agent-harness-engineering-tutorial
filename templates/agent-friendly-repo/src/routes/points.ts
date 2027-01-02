import { members } from "../data/members.ts";
import { addPoints } from "../services/points.ts";
import type { Route } from "../shared/http.ts";

export const pointRoutes: Route[] = [
  {
    method: "GET", path: "/members/:id/points",
    run: ({ params }) => {
      const member = members.find(params.id!);
      if (!member) return Response.json({ message: "회원이 없습니다." }, { status: 400 });
      return { points: member.points };
    },
  },
  { method: "POST", path: "/members/:id/points", run: ({ params, body }) => ({ points: addPoints(params.id!, body.paid, body.birthMonth) }) },
];
