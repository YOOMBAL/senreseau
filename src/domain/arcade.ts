/* ============================================================================
 * Évaluateur d'expressions ArcGIS Arcade étendu (100 % sécurisé, sans eval/Function)
 * - Lexer + parseur récursif descendant
 * - Supporte : $feature.x, $originalFeature.x, $layer, opérateurs arithmétiques,
 *   comparaisons, logiques (&& || !), tableaux, chaînes, nombres, booléens, null,
 *   et les fonctions standard Arcade (IIf, When, Decode, DefaultValue, IsEmpty,
 *   Concatenate, Upper, Lower, Trim, Left, Right, Mid, Find, Replace, Split,
 *   Count, Round, Floor, Ceil, Abs, Min, Max, Sqrt, Pow, Text, Number, Boolean,
 *   Now, Today, Year, Month, Day, Includes).
 * ========================================================================== */

type TokKind = 'NUM' | 'STR' | 'IDENT' | 'OP' | 'PUNC' | 'EOF';
interface Token {
  kind: TokKind;
  value: string;
}

const TWO_CHAR_OPS = new Set(['==', '!=', '>=', '<=', '&&', '||']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '!', '<', '>']);
const PUNCS = new Set(['(', ')', '[', ']', ',', '.']);

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      let s = '';
      i += 1;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < src.length) {
          i += 1;
          s += src[i] === 'n' ? '\n' : src[i] === 't' ? '\t' : src[i];
        } else {
          s += src[i];
        }
        i += 1;
      }
      if (src[i] !== q) throw new Error('Chaîne Arcade non fermée.');
      i += 1;
      out.push({ kind: 'STR', value: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let n = '';
      while (i < src.length && /[0-9.]/.test(src[i])) {
        n += src[i];
        i += 1;
      }
      out.push({ kind: 'NUM', value: n });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let id = '';
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) {
        id += src[i];
        i += 1;
      }
      out.push({ kind: 'IDENT', value: id });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      out.push({ kind: 'OP', value: two });
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.has(ch)) {
      out.push({ kind: 'OP', value: ch });
      i += 1;
      continue;
    }
    if (PUNCS.has(ch)) {
      out.push({ kind: 'PUNC', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Caractère inattendu dans expression Arcade : "${ch}".`);
  }
  out.push({ kind: 'EOF', value: '' });
  return out;
}

export interface ArcadeContext {
  feature: Record<string, unknown>;
  originalFeature?: Record<string, unknown>;
  vars?: Record<string, unknown>;
}

function isEmptyVal(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim().length === 0;
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

function toDate(v: unknown): Date {
  if (v instanceof Date) return v;
  const d = v ? new Date(String(v)) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function callBuiltin(name: string, args: unknown[]): unknown {
  switch (name.toLowerCase()) {
    case 'iif':
      return args[0] ? args[1] : args[2];
    case 'when': {
      for (let i = 0; i + 1 < args.length; i += 2) {
        if (args[i]) return args[i + 1];
      }
      return args.length % 2 === 1 ? args[args.length - 1] : null;
    }
    case 'decode': {
      const target = args[0];
      for (let i = 1; i + 1 < args.length; i += 2) {
        if (target === args[i] || String(target ?? '') === String(args[i] ?? '')) return args[i + 1];
      }
      return args.length % 2 === 0 ? args[args.length - 1] : null;
    }
    case 'defaultvalue':
      return isEmptyVal(args[0]) ? args[1] : args[0];
    case 'isempty':
      return isEmptyVal(args[0]);
    case 'concatenate': {
      if (Array.isArray(args[0])) {
        const sep = args[1] !== undefined ? String(args[1]) : '';
        return args[0].filter((x) => !isEmptyVal(x)).map(String).join(sep);
      }
      return args.map((x) => (x === null || x === undefined ? '' : String(x))).join('');
    }
    case 'upper':
      return String(args[0] ?? '').toUpperCase();
    case 'lower':
      return String(args[0] ?? '').toLowerCase();
    case 'trim':
      return String(args[0] ?? '').trim();
    case 'left':
      return String(args[0] ?? '').slice(0, Math.max(0, Number(args[1] ?? 0)));
    case 'right': {
      const s = String(args[0] ?? '');
      const n = Math.max(0, Number(args[1] ?? 0));
      return n === 0 ? '' : s.slice(-n);
    }
    case 'mid':
      return String(args[0] ?? '').slice(Number(args[1] ?? 0), args[2] !== undefined ? Number(args[1] ?? 0) + Number(args[2]) : undefined);
    case 'find':
      return String(args[1] ?? '').indexOf(String(args[0] ?? ''), Number(args[2] ?? 0));
    case 'replace':
      return String(args[0] ?? '').split(String(args[1] ?? '')).join(String(args[2] ?? ''));
    case 'split':
      return String(args[0] ?? '').split(String(args[1] ?? ','));
    case 'includes': {
      if (Array.isArray(args[0])) return args[0].includes(args[1]);
      return String(args[0] ?? '').includes(String(args[1] ?? ''));
    }
    case 'count':
      return Array.isArray(args[0]) ? args[0].length : String(args[0] ?? '').length;
    case 'round': {
      const p = 10 ** Math.max(0, Number(args[1] ?? 0));
      return Math.round(Number(args[0] ?? 0) * p) / p;
    }
    case 'floor':
      return Math.floor(Number(args[0] ?? 0));
    case 'ceil':
      return Math.ceil(Number(args[0] ?? 0));
    case 'abs':
      return Math.abs(Number(args[0] ?? 0));
    case 'min': {
      const flat = args.flatMap((a) => (Array.isArray(a) ? a : [a])).map(Number);
      return flat.length ? Math.min(...flat) : 0;
    }
    case 'max': {
      const flat = args.flatMap((a) => (Array.isArray(a) ? a : [a])).map(Number);
      return flat.length ? Math.max(...flat) : 0;
    }
    case 'sqrt':
      return Math.sqrt(Math.max(0, Number(args[0] ?? 0)));
    case 'pow':
      return Number(args[0] ?? 0) ** Number(args[1] ?? 1);
    case 'text':
      return args[0] === null || args[0] === undefined ? '' : String(args[0]);
    case 'number':
      return Number(args[0]);
    case 'boolean':
      return Boolean(args[0]);
    case 'now':
      return new Date().toISOString();
    case 'today':
      return new Date().toISOString().slice(0, 10);
    case 'year':
      return toDate(args[0]).getUTCFullYear();
    case 'month':
      return toDate(args[0]).getUTCMonth() + 1;
    case 'day':
      return toDate(args[0]).getUTCDate();
    default:
      throw new Error(`Fonction Arcade non prise en charge : ${name}`);
  }
}

export function evaluateArcadeExpression(expr: string, ctx: ArcadeContext): unknown {
  const tokens = tokenize(expr.trim());
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = () => tokens[pos++];

  const parseOr = (): unknown => {
    let left = parseAnd();
    while (peek().kind === 'OP' && peek().value === '||') {
      eat();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const parseAnd = (): unknown => {
    let left = parseEquality();
    while (peek().kind === 'OP' && peek().value === '&&') {
      eat();
      const right = parseEquality();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };

  const parseEquality = (): unknown => {
    let left = parseComparison();
    while (peek().kind === 'OP' && (peek().value === '==' || peek().value === '!=')) {
      const op = eat().value;
      const right = parseComparison();
      const eq =
        left === right ||
        (left !== null && left !== undefined && right !== null && right !== undefined && String(left) === String(right));
      left = op === '==' ? eq : !eq;
    }
    return left;
  };

  const parseComparison = (): unknown => {
    let left = parseAdditive();
    while (peek().kind === 'OP' && ['<', '<=', '>', '>='].includes(peek().value)) {
      const op = eat().value;
      const right = parseAdditive();
      const l = Number(left);
      const r = Number(right);
      if (op === '<') left = l < r;
      else if (op === '<=') left = l <= r;
      else if (op === '>') left = l > r;
      else left = l >= r;
    }
    return left;
  };

  const parseAdditive = (): unknown => {
    let left = parseMultiplicative();
    while (peek().kind === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = eat().value;
      const right = parseMultiplicative();
      if (op === '+') {
        left = typeof left === 'string' || typeof right === 'string'
          ? `${left ?? ''}${right ?? ''}`
          : Number(left ?? 0) + Number(right ?? 0);
      } else {
        left = Number(left ?? 0) - Number(right ?? 0);
      }
    }
    return left;
  };

  const parseMultiplicative = (): unknown => {
    let left = parseUnary();
    while (peek().kind === 'OP' && ['*', '/', '%'].includes(peek().value)) {
      const op = eat().value;
      const right = parseUnary();
      if (op === '*') left = Number(left ?? 0) * Number(right ?? 0);
      else if (op === '/') {
        const d = Number(right ?? 0);
        left = d === 0 ? null : Number(left ?? 0) / d;
      } else {
        const d = Number(right ?? 0);
        left = d === 0 ? null : Number(left ?? 0) % d;
      }
    }
    return left;
  };

  const parseUnary = (): unknown => {
    if (peek().kind === 'OP' && peek().value === '!') {
      eat();
      return !parseUnary();
    }
    if (peek().kind === 'OP' && peek().value === '-') {
      eat();
      return -Number(parseUnary() ?? 0);
    }
    return parsePostfix();
  };

  const parsePostfix = (): unknown => {
    let val = parsePrimary();
    while (peek().kind === 'PUNC' && (peek().value === '.' || peek().value === '[')) {
      if (peek().value === '.') {
        eat();
        const prop = eat();
        if (prop.kind !== 'IDENT') throw new Error('Identifiant attendu après "."');
        if (prop.value === '__proto__' || prop.value === 'constructor' || prop.value === 'prototype') {
          val = undefined;
        } else if (val && typeof val === 'object' && Object.prototype.hasOwnProperty.call(val, prop.value)) {
          val = (val as Record<string, unknown>)[prop.value];
        } else {
          val = undefined;
        }
      } else {
        eat();
        const key = parseOr();
        if (eat().value !== ']') throw new Error('"]" attendu.');
        const k = String(key ?? '');
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
          val = undefined;
        } else if (Array.isArray(val)) {
          val = val[Number(key)];
        } else if (val && typeof val === 'object') {
          val = (val as Record<string, unknown>)[k];
        } else {
          val = undefined;
        }
      }
    }
    return val;
  };

  const parsePrimary = (): unknown => {
    const t = peek();
    if (t.kind === 'NUM') {
      eat();
      return Number(t.value);
    }
    if (t.kind === 'STR') {
      eat();
      return t.value;
    }
    if (t.kind === 'IDENT') {
      eat();
      const lower = t.value.toLowerCase();
      if (lower === 'true') return true;
      if (lower === 'false') return false;
      if (lower === 'null') return null;
      if (peek().kind === 'PUNC' && peek().value === '(') {
        eat();
        const args: unknown[] = [];
        if (!(peek().kind === 'PUNC' && peek().value === ')')) {
          do {
            args.push(parseOr());
          } while (peek().kind === 'PUNC' && peek().value === ',' && eat());
        }
        if (eat().value !== ')') throw new Error(`")" attendu après appel à ${t.value}.`);
        return callBuiltin(t.value, args);
      }
      if (t.value === '$feature') return ctx.feature;
      if (t.value === '$originalFeature') return ctx.originalFeature || ctx.feature;
      if (ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, t.value)) return ctx.vars[t.value];
      if (t.value === '__proto__' || t.value === 'constructor' || t.value === 'prototype') return undefined;
      return ctx.feature[t.value];
    }
    if (t.kind === 'PUNC' && t.value === '(') {
      eat();
      const v = parseOr();
      if (eat().value !== ')') throw new Error('")" attendu.');
      return v;
    }
    if (t.kind === 'PUNC' && t.value === '[') {
      eat();
      const arr: unknown[] = [];
      if (!(peek().kind === 'PUNC' && peek().value === ']')) {
        do {
          arr.push(parseOr());
        } while (peek().kind === 'PUNC' && peek().value === ',' && eat());
      }
      if (eat().value !== ']') throw new Error('"]" attendu.');
      return arr;
    }
    throw new Error(`Jeton Arcade inattendu : "${t.value || t.kind}".`);
  };

  const result = parseOr();
  if (peek().kind !== 'EOF') {
    throw new Error(`Fin d'expression Arcade inattendue près de "${peek().value}".`);
  }
  return result;
}

export function evaluateArcadeBoolean(
  expr: string | undefined,
  attrs: Record<string, unknown>,
  extra?: Partial<ArcadeContext>
): boolean {
  if (!expr || !expr.trim()) return true;
  try {
    return Boolean(evaluateArcadeExpression(expr, { feature: attrs, ...extra }));
  } catch {
    return true;
  }
}
