/**
 * Safe, deterministic math expression evaluator (no eval / new Function).
 * Supports arithmetic (+ - * / ^ %), parentheses, constants (pi, e),
 * standard math functions, and Fibonacci helpers.
 */

export interface MathEvalResult {
  expression: string;
  value: number;
  rounded: string;
  steps?: string[];
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let seenDot = false;
      while (i < input.length && /[0-9.]/.test(input[i])) {
        if (input[i] === '.') {
          if (seenDot) throw new Error(`Invalid number literal near "${numStr}."`);
          seenDot = true;
        }
        numStr += input[i++];
      }
      // Scientific notation e.g. 1e-5
      if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
        const next = input[i + 1];
        if (next && /[0-9+-]/.test(next)) {
          numStr += input[i++];
          if (input[i] === '+' || input[i] === '-') numStr += input[i++];
          if (i >= input.length || !/[0-9]/.test(input[i])) {
            throw new Error(`Invalid scientific notation near "${numStr}"`);
          }
          while (i < input.length && /[0-9]/.test(input[i])) numStr += input[i++];
        }
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) throw new Error(`Invalid number "${numStr}"`);
      tokens.push({ type: 'num', value });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) id += input[i++];
      tokens.push({ type: 'id', value: id.toLowerCase() });
      continue;
    }
    if ('+-*/^%'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i += 1;
      continue;
    }
    throw new Error(
      `Unexpected character "${ch}" at position ${i + 1}. Use standard math syntax like "exp(0)+exp(1)+exp(1)+exp(2)+exp(3)+exp(5)" or "fib_exp_sum(6)".`
    );
  }
  return tokens;
}

export function fibonacciSequence(count: number, startAtOne = false): number[] {
  if (!Number.isInteger(count) || count < 1 || count > 60) {
    throw new Error('Fibonacci count must be an integer between 1 and 60.');
  }
  const seq: number[] = [];
  let a = startAtOne ? 1 : 0;
  let b = 1;
  for (let i = 0; i < count; i++) {
    seq.push(a);
    const next = a + b;
    a = b;
    b = next;
  }
  return seq;
}

function nthFib(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 70) {
    throw new Error('fib(n) expects an integer n between 0 and 70 (fib(0)=0, fib(1)=1, fib(2)=1, ...).');
  }
  if (n === 0) return 0;
  let a = 0;
  let b = 1;
  for (let i = 2; i <= n; i++) {
    const next = a + b;
    a = b;
    b = next;
  }
  return b;
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) {
    throw new Error('fact(n) expects an integer n between 0 and 170.');
  }
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

function expectArgs(name: string, args: number[], min: number, max = min): void {
  if (args.length < min || args.length > max) {
    const expected = min === max ? `${min}` : `${min}..${max}`;
    throw new Error(`Function "${name}" expects ${expected} argument(s), got ${args.length}.`);
  }
}

function splitStatements(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ';' || ch === ',' || ch === '\n')) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

function formatNum(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/\.?0+$/, '');
}

function evalSingleExpression(
  expression: string,
  vars: Map<string, number>,
  steps: string[]
): number {
  const tokens = tokenize(expression);
  if (tokens.length === 0) {
    throw new Error('No math tokens found in expression.');
  }

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const callFunction = (name: string, args: number[]): number => {
    switch (name) {
      case 'sqrt':
        expectArgs(name, args, 1);
        if (args[0] < 0) throw new Error(`sqrt(${args[0]}) is not a real number.`);
        return Math.sqrt(args[0]);
      case 'abs':
        expectArgs(name, args, 1);
        return Math.abs(args[0]);
      case 'exp':
        expectArgs(name, args, 1);
        return Math.exp(args[0]);
      case 'ln':
        expectArgs(name, args, 1);
        if (args[0] <= 0) throw new Error(`ln(${args[0]}) requires a positive number.`);
        return Math.log(args[0]);
      case 'log':
      case 'log10':
        expectArgs(name, args, 1);
        if (args[0] <= 0) throw new Error(`${name}(${args[0]}) requires a positive number.`);
        return Math.log10(args[0]);
      case 'log2':
        expectArgs(name, args, 1);
        if (args[0] <= 0) throw new Error(`log2(${args[0]}) requires a positive number.`);
        return Math.log2(args[0]);
      case 'sin':
        expectArgs(name, args, 1);
        return Math.sin(args[0]);
      case 'cos':
        expectArgs(name, args, 1);
        return Math.cos(args[0]);
      case 'tan':
        expectArgs(name, args, 1);
        return Math.tan(args[0]);
      case 'sind': {
        expectArgs(name, args, 1);
        const v = Math.sin((args[0] * Math.PI) / 180);
        return Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v;
      }
      case 'cosd': {
        expectArgs(name, args, 1);
        const v = Math.cos((args[0] * Math.PI) / 180);
        return Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v;
      }
      case 'tand': {
        expectArgs(name, args, 1);
        const rad = (args[0] * Math.PI) / 180;
        if (Math.abs(Math.cos(rad)) < 1e-12) {
          throw new Error(`tan(${args[0]}°) is undefined.`);
        }
        const v = Math.tan(rad);
        return Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v;
      }
      case 'floor':
        expectArgs(name, args, 1);
        return Math.floor(args[0]);
      case 'ceil':
        expectArgs(name, args, 1);
        return Math.ceil(args[0]);
      case 'round':
        expectArgs(name, args, 1, 2);
        if (args.length === 2) {
          const factor = Math.pow(10, args[1]);
          return Math.round(args[0] * factor) / factor;
        }
        return Math.round(args[0]);
      case 'pow':
        expectArgs(name, args, 2);
        return Math.pow(args[0], args[1]);
      case 'sum':
        expectArgs(name, args, 1, 100);
        return args.reduce((a, b) => a + b, 0);
      case 'avg':
      case 'mean':
        expectArgs(name, args, 1, 100);
        return args.reduce((a, b) => a + b, 0) / args.length;
      case 'min':
        expectArgs(name, args, 1, 100);
        return Math.min(...args);
      case 'max':
        expectArgs(name, args, 1, 100);
        return Math.max(...args);
      case 'fact':
      case 'factorial':
        expectArgs(name, args, 1);
        return factorial(args[0]);
      case 'fib':
        expectArgs(name, args, 1);
        return nthFib(args[0]);
      case 'fib_sum': {
        expectArgs(name, args, 1, 2);
        const startAtOne = args.length === 2 && args[1] !== 0;
        const seq = fibonacciSequence(args[0], startAtOne);
        const total = seq.reduce((a, b) => a + b, 0);
        steps.push(`Fibonacci(${args[0]}): [${seq.join(', ')}] -> sum = ${total}`);
        return total;
      }
      case 'fib_exp_sum': {
        expectArgs(name, args, 1, 2);
        const startAtOne = args.length === 2 && args[1] !== 0;
        const seq = fibonacciSequence(args[0], startAtOne);
        const terms = seq.map((f) => ({ f, val: Math.exp(f) }));
        const total = terms.reduce((a, t) => a + t.val, 0);
        steps.push(
          `Fibonacci(${args[0]}, start=${startAtOne ? 1 : 0}): [${seq.join(', ')}]`,
          ...terms.map((t) => `exp(${t.f}) = ${t.val.toFixed(6)}`),
          `Total = ${total.toFixed(6)}`
        );
        return total;
      }
      default:
        throw new Error(
          `Unknown function "${name}". Supported: sqrt, abs, exp, ln, log, log2, sin, cos, tan, sind, cosd, tand, floor, ceil, round, pow, sum, avg, min, max, fact, fib, fib_sum, fib_exp_sum.`
        );
    }
  };

  // Grammar:
  // expr   := term (('+' | '-') term)*
  // term   := unary (('*' | '/' | '%') unary)*
  // unary  := ('+' | '-') unary | power
  // power  := primary ('^' unary)?
  // primary := num | '(' expr ')' | id '(' args? ')' | id
  const parseExpr = (): number => {
    let left = parseTerm();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
        consume();
        const right = parseTerm();
        left = t.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (true) {
      const t = peek();
      if (t?.type === 'op' && (t.value === '*' || t.value === '/' || t.value === '%')) {
        consume();
        const right = parseUnary();
        if (t.value === '*') left *= right;
        else if (t.value === '/') {
          if (right === 0) {
            throw new Error('Division by zero detected. Check your denominator and try again.');
          }
          left /= right;
        } else {
          if (right === 0) {
            throw new Error('Modulo by zero detected. Check your divisor and try again.');
          }
          left %= right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      const val = parseUnary();
      return t.value === '-' ? -val : val;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePrimary();
    const t = peek();
    if (t?.type === 'op' && t.value === '^') {
      consume();
      const exponent = parseUnary();
      return Math.pow(base, exponent);
    }
    return base;
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression. Check for missing operands or parentheses.');
    if (t.type === 'num') {
      consume();
      return t.value;
    }
    if (t.type === 'lparen') {
      consume();
      const val = parseExpr();
      if (peek()?.type !== 'rparen') {
        throw new Error('Mismatched parentheses: missing closing ")".');
      }
      consume();
      return val;
    }
    if (t.type === 'id') {
      consume();
      if (peek()?.type === 'lparen') {
        consume();
        const args: number[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseExpr());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.type !== 'rparen') {
          throw new Error(`Missing closing ")" in call to "${t.value}(...)".`);
        }
        consume();
        return callFunction(t.value, args);
      }
      if (vars.has(t.value)) return vars.get(t.value)!;
      if (t.value === 'pi') return Math.PI;
      if (t.value === 'e') return Math.E;
      throw new Error(
        `Unknown identifier "${t.value}". Available constants: pi, e. Functions require parentheses like "exp(2)" or "fib(5)". Or define variables first like "x = 27, y = 25, z = x - y".`
      );
    }
    throw new Error(`Unexpected token "${t.type}" in expression. Check operator placement.`);
  };

  const value = parseExpr();
  if (pos < tokens.length) {
    throw new Error(`Unexpected trailing input starting at token ${pos + 1}. Check missing operators.`);
  }
  if (!Number.isFinite(value)) {
    throw new Error(`Expression "${expression}" overflowed or produced a non-finite result (${value}).`);
  }
  return value;
}

export function evaluateMathExpression(rawExpression: string): MathEvalResult {
  const expression = rawExpression.trim();
  if (!expression) {
    throw new Error(
      'Expression is empty. Provide a math expression like "sqrt(144) + 5^2", "fib_exp_sum(6)", or "x = 27, y = 25, z = x - y".'
    );
  }
  if (expression.length > 600) {
    throw new Error('Expression is too long (max 600 characters).');
  }

  const statements = splitStatements(expression);
  const vars = new Map<string, number>();
  const steps: string[] = [];
  let lastValue = NaN;

  // Allow chaining a single statement without comma separators? Handled by splitStatements on `,`, `;`, `\n`.
  for (const stmt of statements) {
    const assignMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(stmt);
    if (assignMatch) {
      const name = assignMatch[1].toLowerCase();
      if (name === 'pi' || name === 'e') {
        throw new Error(`Cannot reassign built-in constant "${name}". Choose another variable name.`);
      }
      // Support trailing "=" inside assignment chain like "z = x - y ="
      const rhs = assignMatch[2].replace(/=+$/, '').trim();
      const val = evalSingleExpression(rhs, vars, steps);
      vars.set(name, val);
      steps.push(`${name} = ${formatNum(val)}`);
      lastValue = val;
    } else {
      const cleaned = stmt.replace(/=+$/, '').trim();
      if (!cleaned) continue;
      lastValue = evalSingleExpression(cleaned, vars, steps);
    }
  }

  if (!Number.isFinite(lastValue)) {
    throw new Error(`Could not evaluate "${expression}" to a finite number.`);
  }

  return {
    expression,
    value: lastValue,
    rounded: formatNum(lastValue),
    steps: steps.length > 0 ? steps : undefined,
  };
}
