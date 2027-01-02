import { getMember } from "../services/members.ts";
import type { Route } from "../shared/http.ts";
import { maskPhone } from "../shared/mask.ts";

export const memberRoutes: Route[] = [
  {
    method: "GET", path: "/members/:id",
    run: ({ params }) => {
      const { id, name, phone, points } = getMember(params.id!);
      return { id, name, phone: maskPhone(phone), points };
    },
  },
];
