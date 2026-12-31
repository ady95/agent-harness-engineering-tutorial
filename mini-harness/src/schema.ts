/** 도구 입력에 쓰는 JSON Schema의 일부. 이 책의 도구에 필요한 것만 지원한다. */
export type Schema =
  | { type: "string"; description?: string; enum?: string[] }
  | { type: "integer"; description?: string; minimum?: number; maximum?: number }
  | { type: "boolean"; description?: string }
  | { type: "array"; description?: string; items: Schema }
  | ObjectSchema;
export type ObjectSchema = {
  type: "object";
  description?: string;
  properties: Record<string, Schema>;
  required: string[];
  additionalProperties: false;
};

const NAMES = { string: "문자열", integer: "정수", boolean: "true 또는 false", array: "배열", object: "객체" };

/** 틀린 곳을 모두 찾아 문장으로 돌려준다. 비어 있으면 올바른 입력이다. */
export function check(schema: Schema, value: unknown, path = ""): string[] {
  const at = path || "입력";
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
  if (actual !== schema.type) return [`${at}: ${NAMES[schema.type]}이어야 하는데 ${JSON.stringify(value)?.slice(0, 50)}을(를) 받았습니다.`];
  if (schema.type === "string" && schema.enum && !schema.enum.includes(value as string))
    return [`${at}: ${schema.enum.join(", ")} 가운데 하나여야 합니다.`];
  if (schema.type === "integer") {
    const { minimum = -Infinity, maximum = Infinity } = schema;
    if ((value as number) < minimum || (value as number) > maximum) return [`${at}: ${minimum}에서 ${maximum} 사이여야 합니다.`];
  }
  if (schema.type === "array") return (value as unknown[]).flatMap((item, index) => check(schema.items, item, `${path}[${index}]`));
  if (schema.type === "object") {
    const object = value as Record<string, unknown>;
    const inside = (key: string) => (path ? `${path}.${key}` : key);
    return [
      ...schema.required.filter((key) => !(key in object)).map((key) => `${inside(key)}: 꼭 필요한 값인데 없습니다.`),
      ...Object.keys(object).filter((key) => !Object.hasOwn(schema.properties, key))
        .map((key) => `${inside(key)}: 모르는 항목입니다. 쓸 수 있는 항목은 ${Object.keys(schema.properties).join(", ") || "없습니다"}입니다.`),
      ...Object.entries(schema.properties).flatMap(([key, child]) => (key in object ? check(child, object[key], inside(key)) : [])),
    ];
  }
  return [];
}

/** 문자열 인자만 받는 도구의 입력 형식을 만든다. */
export function strings(properties: Record<string, string>): ObjectSchema {
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(properties).map(([name, description]) => [name, { type: "string", description }])),
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
