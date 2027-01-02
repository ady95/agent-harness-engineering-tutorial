export type Value = number | string | boolean;
type Node =
  | { kind: "value"; value: Value } | { kind: "cell"; name: string } | { kind: "range"; from: string; to: string }
  | { kind: "unary"; op: string; of: Node } | { kind: "percent"; of: Node } | { kind: "binary"; op: string; left: Node; right: Node }
  | { kind: "call"; name: string; args: Node[] };
type Token = { type: "number" | "text" | "name" | "cell" | "op" | "end"; text: string };
/** 칸이 비었다는 것을 0이나 빈 글과 구별한다. */
const EMPTY = Symbol("empty");
type Inner = Value | typeof EMPTY;

class CellError extends Error {
  constructor(readonly code: string) { super(code); }
}
const fail = (code: string): never => { throw new CellError(code); };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|"((?:[^"]|"")*)"|(\$?[A-Za-z]{1,2}\$?[1-9]\d*(?![A-Za-z\d_(]))|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),:]))/y;
  let at = 0;
  while (source.slice(at).trim()) {
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (!match) return fail("#ERROR!");
    at = pattern.lastIndex;
    const [, number, text, cell, name, op] = match;
    if (number !== undefined) tokens.push({ type: "number", text: number });
    else if (text !== undefined) tokens.push({ type: "text", text: text.replaceAll('""', '"') });
    else if (cell !== undefined) tokens.push({ type: "cell", text: cell.replaceAll("$", "").toUpperCase() });
    else if (name !== undefined) tokens.push({ type: "name", text: name.toUpperCase() });
    else tokens.push({ type: "op", text: op! });
  }
  return [...tokens, { type: "end", text: "" }];
}

const LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];

function parse(source: string): Node {
  const tokens = tokenize(source);
  let at = 0;
  const isOp = (...ops: string[]) => tokens[at]!.type === "op" && ops.includes(tokens[at]!.text);
  const expect = (op: string) => { if (!isOp(op)) fail("#ERROR!"); at++; };
  const binary = (level: number): Node => {
    if (level === LEVELS.length) return percent();
    let left = binary(level + 1);
    while (isOp(...LEVELS[level]!)) left = { kind: "binary", op: tokens[at++]!.text, left, right: binary(level + 1) };
    return left;
  };
  const percent = (): Node => {
    let node = unary();
    while (isOp("%")) { at++; node = { kind: "percent", of: node }; }
    return node;
  };
  const unary = (): Node => (isOp("-", "+") ? { kind: "unary", op: tokens[at++]!.text, of: unary() } : primary());
  const primary = (): Node => {
    const token = tokens[at++]!;
    if (token.type === "number") return { kind: "value", value: Number(token.text) };
    if (token.type === "text") return { kind: "value", value: token.text };
    if (token.type === "cell") {
      if (!isOp(":")) return { kind: "cell", name: token.text };
      at++;
      const to = tokens[at++]!;
      return to.type === "cell" ? { kind: "range", from: token.text, to: to.text } : fail("#ERROR!");
    }
    if (token.type === "name") {
      if (!isOp("(")) return token.text === "TRUE" || token.text === "FALSE" ? { kind: "value", value: token.text === "TRUE" } : { kind: "call", name: "", args: [] };
      at++;
      const args: Node[] = [];
      if (!isOp(")")) do args.push(binary(0)); while (isOp(",") && at++ >= 0);
      expect(")");
      return { kind: "call", name: token.text, args };
    }
    if (token.type === "op" && token.text === "(") {
      const node = binary(0);
      expect(")");
      return node;
    }
    return fail("#ERROR!");
  };
  const node = binary(0);
  if (tokens[at]!.type !== "end") fail("#ERROR!");
  return node;
}

const readNumber = (text: string): number | undefined => (/^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(text) ? Number(text) : undefined);
const toNumber = (value: Inner): number => {
  if (value === EMPTY) return 0;
  if (typeof value === "string") return readNumber(value) ?? fail("#VALUE!");
  return Number(value);
};
const toText = (value: Inner): string => (value === EMPTY ? "" : typeof value === "boolean" ? String(value).toUpperCase() : String(value));
const finite = (value: number): number => (Number.isFinite(value) ? value : fail("#VALUE!"));

function compare(left: Inner, right: Inner): number {
  const fill = (value: Inner, other: Inner): Value => (value !== EMPTY ? value : typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const [a, b] = [fill(left, right), fill(right, left)];
  const rank = (value: Value) => ["number", "string", "boolean"].indexOf(typeof value);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const [x, y] = typeof a === "string" ? [a.toLowerCase(), (b as string).toLowerCase()] : [a, b];
  return x < y ? -1 : x > y ? 1 : 0;
}

const columnOf = (name: string) => [...name.replace(/\d+/, "")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
const rowOf = (name: string) => Number(name.replace(/\D+/, ""));
const columnName = (column: number): string => (column > 26 ? String.fromCharCode(64 + Math.floor((column - 1) / 26)) : "") + String.fromCharCode(65 + ((column - 1) % 26));
function namesIn(from: string, to: string): string[] {
  const [left, right] = [columnOf(from), columnOf(to)].sort((a, b) => a - b) as [number, number];
  const [top, bottom] = [rowOf(from), rowOf(to)].sort((a, b) => a - b) as [number, number];
  const names: string[] = [];
  for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) names.push(`${columnName(column)}${row}`);
  return names;
}

function round(value: number, digits: number): number {
  const shift = (number: number, by: number) => { const [base, power = "0"] = String(number).split("e"); return Number(`${base}e${Number(power) + by}`); };
  return Math.sign(value) * shift(Math.round(shift(Math.abs(value), digits)), -digits) || 0;
}

export function evaluate(cells: Record<string, string>, name: string): Value {
  const sheet = new Map(Object.entries(cells).map(([key, text]) => [key.toUpperCase(), text]));
  const done = new Map<string, Inner | CellError>();
  const active: string[] = [];
  const looped = new Set<string>();

  const cell = (key: string): Inner => {
    const known = done.get(key);
    if (known instanceof CellError) throw known;
    if (known !== undefined) return known;
    if (active.includes(key)) {
      for (const item of active.slice(active.indexOf(key))) looped.add(item);
      return fail("#CYCLE!");
    }
    active.push(key);
    let result: Inner | CellError;
    try { result = content(sheet.get(key) ?? ""); } catch (error) {
      if (!(error instanceof CellError)) throw error;
      result = error;
    }
    active.pop();
    if (looped.has(key)) result = new CellError("#CYCLE!");
    done.set(key, result);
    if (result instanceof CellError) throw result;
    return result;
  };
  const content = (text: string): Inner => {
    if (text.startsWith("=")) {
      const value = run(parse(text.slice(1)));
      return value === EMPTY ? 0 : value;
    }
    if (text === "") return EMPTY;
    if (/^\s*(true|false)\s*$/i.test(text)) return text.trim().toUpperCase() === "TRUE";
    return readNumber(text) ?? text;
  };
  const run = (node: Node): Inner => {
    switch (node.kind) {
      case "value": return node.value;
      case "cell": return cell(node.name);
      case "range": return fail("#VALUE!");
      case "unary": { const value = toNumber(run(node.of)); return node.op === "-" ? 0 - value : value; }
      case "percent": return toNumber(run(node.of)) / 100;
      case "binary": return operate(node.op, run(node.left), run(node.right));
      case "call": return call(node.name, node.args);
    }
  };
  const operate = (op: string, left: Inner, right: Inner): Value => {
    if (op === "&") return toText(left) + toText(right);
    if (LEVELS[0]!.includes(op)) {
      const order = compare(left, right);
      return { "=": order === 0, "<>": order !== 0, "<": order < 0, ">": order > 0, "<=": order <= 0, ">=": order >= 0 }[op]!;
    }
    const [a, b] = [toNumber(left), toNumber(right)];
    if (op === "/") return b === 0 ? fail("#DIV/0!") : finite(a / b);
    return finite(op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : a ** b);
  };
  const numbers = (args: Node[], loose = false): number[] => args.flatMap((node) => {
    if (node.kind === "range" || node.kind === "cell") {
      const values = (node.kind === "range" ? namesIn(node.from, node.to) : [node.name]).map(cell);
      return values.filter((value) => typeof value === "number");
    }
    const value = run(node);
    return loose && typeof value === "string" && readNumber(value) === undefined ? [] : [toNumber(value)];
  });
  const call = (name: string, args: Node[]): Inner => {
    const need = (least: number, most = least) => { if (args.length < least || args.length > most) fail("#ERROR!"); };
    switch (name) {
      case "SUM": need(1, Infinity); return finite(numbers(args).reduce((sum, value) => sum + value, 0));
      case "COUNT": need(1, Infinity); return numbers(args, true).length;
      case "AVERAGE": { need(1, Infinity); const values = numbers(args); return values.length === 0 ? fail("#DIV/0!") : finite(values.reduce((sum, value) => sum + value, 0) / values.length); }
      case "MIN": case "MAX": { need(1, Infinity); const values = numbers(args); return values.length === 0 ? 0 : Math[name === "MIN" ? "min" : "max"](...values); }
      case "IF": need(2, 3); return toNumber(run(args[0]!)) !== 0 ? run(args[1]!) : args[2] ? run(args[2]) : false;
      case "IFERROR": need(2); try { return run(args[0]!); } catch (error) { if (error instanceof CellError) return run(args[1]!); throw error; }
      case "ROUND": { need(2); const [value, digits] = [toNumber(run(args[0]!)), toNumber(run(args[1]!))]; return round(value, Math.trunc(digits)); }
      case "LEN": need(1); return toText(run(args[0]!)).length;
      case "CONCAT": need(1, Infinity); return args.flatMap((node): Inner[] => (node.kind === "range" ? namesIn(node.from, node.to).map(cell) : [run(node)])).map(toText).join("");
      default: return fail("#NAME?");
    }
  };
  try {
    const value = cell(name.replaceAll("$", "").toUpperCase());
    return value === EMPTY ? "" : value;
  } catch (error) {
    if (error instanceof CellError) return error.code;
    throw error;
  }
}
