import { CodeLanguage } from './protocol.js';

export type ResolvedCodeLanguage = Exclude<CodeLanguage, 'auto'>;

export type CodeTokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'number'
  | 'comment'
  | 'type'
  | 'function'
  | 'operator';

export interface CodeToken {
  text: string;
  kind: CodeTokenKind;
}

const KEYWORDS_BY_LANG: Record<string, Set<string>> = {
  typescript: new Set([
    'import', 'export', 'from', 'as', 'const', 'let', 'var', 'function', 'return',
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
    'try', 'catch', 'finally', 'throw', 'async', 'await', 'new', 'class',
    'extends', 'implements', 'interface', 'type', 'enum', 'public', 'private',
    'protected', 'readonly', 'true', 'false', 'null', 'undefined', 'void', 'typeof',
    'keyof', 'in', 'of',
  ]),
  javascript: new Set([
    'import', 'export', 'from', 'as', 'const', 'let', 'var', 'function', 'return',
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
    'try', 'catch', 'finally', 'throw', 'async', 'await', 'new', 'class',
    'extends', 'true', 'false', 'null', 'undefined', 'typeof', 'in', 'of',
  ]),
  python: new Set([
    'import', 'from', 'as', 'def', 'class', 'return', 'yield', 'if', 'elif', 'else',
    'for', 'while', 'break', 'continue', 'try', 'except', 'finally', 'raise',
    'with', 'lambda', 'pass', 'async', 'await', 'in', 'is', 'not', 'and', 'or',
    'True', 'False', 'None', 'self',
  ]),
  cpp: new Set([
    '#include', 'using', 'namespace', 'std', 'int', 'long', 'double', 'float',
    'char', 'bool', 'void', 'auto', 'const', 'constexpr', 'struct', 'class',
    'public', 'private', 'protected', 'virtual', 'override', 'template', 'typename',
    'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break',
    'continue', 'new', 'delete', 'nullptr', 'true', 'false',
  ]),
  java: new Set([
    'package', 'import', 'public', 'private', 'protected', 'class', 'interface',
    'extends', 'implements', 'static', 'final', 'void', 'int', 'long', 'double',
    'float', 'boolean', 'char', 'new', 'return', 'if', 'else', 'for', 'while',
    'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
    'throws', 'true', 'false', 'null', 'this', 'super',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'ON',
    'GROUP', 'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'INSERT', 'INTO',
    'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'ALTER', 'DROP',
    'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'AS', 'DISTINCT', 'COUNT', 'SUM',
    'AVG', 'MIN', 'MAX', 'ASC', 'DESC', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  ]),
  bash: new Set([
    'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while',
    'case', 'esac', 'function', 'export', 'local', 'return', 'echo', 'cd',
    'ls', 'grep', 'awk', 'sed', 'curl', 'npm', 'node', 'git', 'python3',
  ]),
};

export function detectCodeLanguage(raw: string): ResolvedCodeLanguage {
  const s = raw.trim();
  if (!s) return 'text';

  if ((s.startsWith('{') || s.startsWith('[')) && (() => { try { JSON.parse(s); return true; } catch { return false; } })()) {
    return 'json';
  }
  if (/^\s*#include\s*</m.test(s) || /\bstd::/.test(s) || /\bcout\s*<</.test(s)) {
    return 'cpp';
  }
  if (/\bpublic\s+static\s+void\s+main\b/.test(s) || /\bSystem\.out\.print/.test(s)) {
    return 'java';
  }
  if (/^\s*(def|class|import|from)\s+\w+/m.test(s) && /:\s*$/m.test(s)) {
    return 'python';
  }
  if (/^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|WITH)\b/im.test(s) && /\b(FROM|INTO|TABLE|WHERE|SET)\b/i.test(s)) {
    return 'sql';
  }
  if (/^\s*<!doctype|^\s*<[a-z]+[\s>]/im.test(s) && /<\/[a-z]+>/i.test(s)) {
    return 'html';
  }
  if (/^\s*[.#@a-zA-Z0-9_-]+\s*\{[^}]*:[^}]*\}/m.test(s) && !/\bfunction\b/.test(s)) {
    return 'css';
  }
  if (/\b(interface|type)\s+[A-Z]\w*/.test(s) || /:\s*(string|number|boolean|void|Promise<)/.test(s)) {
    return 'typescript';
  }
  if (/\b(const|let|function|=>|console\.log|import\s+.*from)\b/.test(s)) {
    return 'javascript';
  }
  if (/^#!\/bin\/(ba)?sh/m.test(s) || /^\s*(npm|git|curl|export)\s+/m.test(s)) {
    return 'bash';
  }
  return 'text';
}

export function looksLikeCode(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const lines = trimmed.split(/\r?\n/);
  if (lines.length >= 2 && /[;{}()=>[\]]|^\s*(def |class |import |SELECT |#include)/m.test(trimmed)) {
    return true;
  }
  if (trimmed.length > 18 && /[{};()=>]|def\s+\w+\(|SELECT\s+.+\s+FROM/i.test(trimmed)) {
    return true;
  }
  return false;
}

function formatBraceLanguage(code: string): string {
  const normalized = code.replace(/\r\n/g, '\n').replace(/\t/g, '  ');
  const rawLines = normalized.split('\n');
  // Check if input already has sensible indentation; if flat, re-indent by braces
  const hasIndent = rawLines.some((l) => /^\s{2,}\S/.test(l));
  if (hasIndent) {
    return rawLines.map((l) => l.replace(/\s+$/, '')).join('\n').trim();
  }

  let indent = 0;
  const out: string[] = [];
  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      out.push('');
      continue;
    }
    if (/^[}\])]/.test(line)) {
      indent = Math.max(0, indent - 1);
    }
    out.push(`${'  '.repeat(indent)}${line}`);
    const opens = (line.match(/[{([]/g) || []).length;
    const closes = (line.match(/[})\]]/g) || []).length;
    const leadingClose = /^[}\])]/.test(line) ? 1 : 0;
    indent = Math.max(0, indent + opens - (closes - leadingClose));
  }
  return out.join('\n').trim();
}

function formatPython(code: string): string {
  return code
    .replace(/\r\n/g, '\n')
    .replace(/\t/g, '    ')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .trim();
}

function formatSql(code: string): string {
  const kwList = [
    'SELECT', 'FROM', 'WHERE', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'JOIN',
    'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'VALUES', 'SET',
    'INSERT INTO', 'UPDATE', 'DELETE FROM',
  ];
  let out = code.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  for (const kw of kwList) {
    const re = new RegExp(`\\b${kw}\\b`, 'gi');
    out = out.replace(re, `\n${kw}`);
  }
  out = out
    .replace(/\b(AND|OR|ON|AS|IN|NOT|IS|NULL|ASC|DESC|DISTINCT|COUNT|SUM|AVG)\b/gi, (m) =>
      m.toUpperCase()
    )
    .replace(/^\n+/, '');
  return out
    .split('\n')
    .map((line) => line.trim())
    .join('\n');
}

export function formatCode(
  rawCode: string,
  requestedLanguage: CodeLanguage = 'auto'
): { formatted: string; language: ResolvedCodeLanguage } {
  const language: ResolvedCodeLanguage =
    requestedLanguage === 'auto' ? detectCodeLanguage(rawCode) : requestedLanguage;

  const cleaned = rawCode.replace(/\r\n/g, '\n').trim();
  if (!cleaned) {
    return { formatted: '', language };
  }

  if (language === 'json') {
    try {
      return {
        formatted: JSON.stringify(JSON.parse(cleaned), null, 2),
        language,
      };
    } catch {
      return { formatted: formatBraceLanguage(cleaned), language };
    }
  }

  if (language === 'python') {
    return { formatted: formatPython(cleaned), language };
  }

  if (language === 'sql') {
    return { formatted: formatSql(cleaned), language };
  }

  if (
    language === 'typescript' ||
    language === 'javascript' ||
    language === 'cpp' ||
    language === 'java' ||
    language === 'css'
  ) {
    return { formatted: formatBraceLanguage(cleaned), language };
  }

  return {
    formatted: cleaned
      .replace(/\t/g, '  ')
      .split('\n')
      .map((l) => l.replace(/\s+$/, ''))
      .join('\n'),
    language,
  };
}

export function tokenizeCodeLine(
  line: string,
  language: ResolvedCodeLanguage
): CodeToken[] {
  if (!line) return [{ text: '', kind: 'plain' }];
  const keywords = KEYWORDS_BY_LANG[language] ?? new Set<string>();
  const tokens: CodeToken[] = [];

  const commentPrefix =
    language === 'python' || language === 'bash' ? '#' : language === 'sql' ? '--' : '//';

  let i = 0;
  while (i < line.length) {
    if (line.startsWith(commentPrefix, i) && !(language === 'cpp' && line.startsWith('#include', i))) {
      tokens.push({ text: line.slice(i), kind: 'comment' });
      break;
    }

    const ch = line[i];

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ text: line.slice(i, j), kind: 'string' });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]))) {
      const match = line.slice(i).match(/^(0x[0-9a-fA-F]+|\d+(\.\d+)?)/);
      if (match) {
        tokens.push({ text: match[0], kind: 'number' });
        i += match[0].length;
        continue;
      }
    }

    // Identifiers / Keywords / Types / Functions
    if (/[A-Za-z_#]/.test(ch)) {
      const match = line.slice(i).match(/^[#A-Za-z_][A-Za-z0-9_]*/);
      if (match) {
        const word = match[0];
        const lookup = language === 'sql' ? word.toUpperCase() : word;
        let kind: CodeTokenKind = 'plain';
        if (keywords.has(lookup)) {
          kind = 'keyword';
        } else if (line[i + word.length] === '(') {
          kind = 'function';
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
          kind = 'type';
        }
        tokens.push({ text: word, kind });
        i += word.length;
        continue;
      }
    }

    // Operators & punctuation
    if (/[=+\-*/%<>!&|^~?:;{}()[\].,]/.test(ch)) {
      tokens.push({ text: ch, kind: 'operator' });
      i += 1;
      continue;
    }

    // Whitespace or fallback run
    const spaceMatch = line.slice(i).match(/^\s+/);
    if (spaceMatch) {
      tokens.push({ text: spaceMatch[0], kind: 'plain' });
      i += spaceMatch[0].length;
    } else {
      tokens.push({ text: ch, kind: 'plain' });
      i += 1;
    }
  }

  return tokens;
}
