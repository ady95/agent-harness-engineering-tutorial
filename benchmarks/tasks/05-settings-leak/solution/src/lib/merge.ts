export type DeepPartial<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** base에 override를 겹친 설정을 돌려준다. 배열은 합치지 않고 통째로 바꾼다. */
export function merge<T extends object>(base: T, override: DeepPartial<T>): T {
  const result = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(override)) {
    const current = result[key];
    if (isObject(value) && isObject(current)) result[key] = merge(current, value);
    else if (value !== undefined) result[key] = value;
  }
  return result as T;
}
