export type Settings = { title: string; page: { size: string; margin: number }; columns: string[] };

export const DEFAULTS: Settings = {
  title: "월간 보고서",
  page: { size: "A4", margin: 20 },
  columns: ["날짜", "금액"],
};
