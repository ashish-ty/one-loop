/**
 * Skip conditions: a tiny deterministic expression language over the Run's inputs
 * and earlier steps' outputs. No functions, no side effects.
 *   expr  := or
 *   or    := and ("||" and)*
 *   and   := not ("&&" not)*
 *   not   := "!" not | cmp
 *   cmp   := atom (("==" | "!=" | "<" | "<=" | ">" | ">=") atom)?
 *   atom  := ref | string | number | true | false | null | "(" expr ")"
 *   ref   := ("inputs" | "outputs") ("." ident)+
 */
export type Cond =
  | { kind: "ref"; path: string[] }
  | { kind: "lit"; value: string | number | boolean | null }
  | { kind: "not"; arg: Cond }
  | { kind: "and" | "or"; left: Cond; right: Cond }
  | { kind: "cmp"; op: "==" | "!=" | "<" | "<=" | ">" | ">="; left: Cond; right: Cond };

type Tok = { t: "op"; v: string } | { t: "str"; v: string } | { t: "num"; v: number } | { t: "id"; v: string };

function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      toks.push({ t: "op", v: two });
      i += 2;
    } else if ("<>!().".includes(c)) {
      toks.push({ t: "op", v: c });
      i++;
    } else if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new Error("unterminated string");
      toks.push({ t: "str", v: src.slice(i + 1, end) });
      i = end + 1;
    } else if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(src.slice(i))!;
      toks.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(src.slice(i))!;
      toks.push({ t: "id", v: m[0] });
      i += m[0].length;
    } else throw new Error(`unexpected "${c}"`);
  }
  return toks;
}

export function parseCondition(src: string): Cond {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const expectOp = (v: string) => {
    if (!isOp(v)) throw new Error(`expected "${v}"`);
    p++;
  };

  function atom(): Cond {
    const tok = toks[p++];
    if (!tok) throw new Error("unexpected end of condition");
    if (tok.t === "str") return { kind: "lit", value: tok.v };
    if (tok.t === "num") return { kind: "lit", value: tok.v };
    if (tok.t === "op" && tok.v === "(") {
      const e = or();
      expectOp(")");
      return e;
    }
    if (tok.t === "id") {
      if (tok.v === "true" || tok.v === "false") return { kind: "lit", value: tok.v === "true" };
      if (tok.v === "null") return { kind: "lit", value: null };
      if (tok.v !== "inputs" && tok.v !== "outputs") throw new Error(`unknown name "${tok.v}": use inputs.<name> or outputs.<step>.<field>`);
      const path = [tok.v];
      while (isOp(".")) {
        p++;
        const id = toks[p++];
        if (!id || id.t !== "id") throw new Error("expected a name after '.'");
        path.push(id.v);
      }
      if (path.length < 2) throw new Error(`"${tok.v}" needs a name after it`);
      return { kind: "ref", path };
    }
    throw new Error(`unexpected "${String(tok.v)}"`);
  }
  function cmp(): Cond {
    const left = atom();
    const tok = peek();
    if (tok?.t === "op" && ["==", "!=", "<", "<=", ">", ">="].includes(tok.v)) {
      p++;
      return { kind: "cmp", op: tok.v as "==", left, right: atom() };
    }
    return left;
  }
  function not(): Cond {
    if (isOp("!")) {
      p++;
      return { kind: "not", arg: not() };
    }
    return cmp();
  }
  function and(): Cond {
    let left = not();
    while (isOp("&&")) {
      p++;
      left = { kind: "and", left, right: not() };
    }
    return left;
  }
  function or(): Cond {
    let left = and();
    while (isOp("||")) {
      p++;
      left = { kind: "or", left, right: and() };
    }
    return left;
  }

  if (toks.length === 0) throw new Error("empty condition");
  const result = or();
  if (p !== toks.length) throw new Error(`unexpected "${String(toks[p]!.v)}"`);
  return result;
}

export interface ConditionContext {
  inputs: Record<string, unknown>;
  outputs: Record<string, Record<string, unknown> | undefined>;
}

function value(c: Cond, ctx: ConditionContext): unknown {
  switch (c.kind) {
    case "lit":
      return c.value;
    case "ref": {
      let v: unknown = ctx;
      for (const k of c.path) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
      return v ?? null;
    }
    default:
      return evaluateCondition(c, ctx);
  }
}

export function evaluateCondition(c: Cond, ctx: ConditionContext): boolean {
  switch (c.kind) {
    case "not":
      return !evaluateCondition(c.arg, ctx);
    case "and":
      return evaluateCondition(c.left, ctx) && evaluateCondition(c.right, ctx);
    case "or":
      return evaluateCondition(c.left, ctx) || evaluateCondition(c.right, ctx);
    case "cmp": {
      const l = value(c.left, ctx);
      const r = value(c.right, ctx);
      if (c.op === "==") return l === r;
      if (c.op === "!=") return l !== r;
      if (typeof l !== "number" || typeof r !== "number") return false;
      return c.op === "<" ? l < r : c.op === "<=" ? l <= r : c.op === ">" ? l > r : l >= r;
    }
    default:
      return Boolean(value(c, ctx));
  }
}

export function conditionRefs(c: Cond): string[] {
  switch (c.kind) {
    case "ref":
      return [c.path.join(".")];
    case "lit":
      return [];
    case "not":
      return conditionRefs(c.arg);
    default:
      return [...conditionRefs(c.left), ...conditionRefs(c.right)];
  }
}
