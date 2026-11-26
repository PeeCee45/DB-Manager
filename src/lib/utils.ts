import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(date: string | Date | null): string {
  if (!date) return 'Never';
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Quotes a database, table or column name so hyphens, spaces etc. are safe in SQL
export function quoteIdentifier(name: string): string {
  if (typeof name !== 'string' || name.length === 0 || name.includes('\0')) {
    throw new Error('Invalid identifier name');
  }
  return `\`${name.replace(/`/g, '``')}\``;
}

// Route params can arrive URL-encoded
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const DESTRUCTIVE_KEYWORDS = ['DROP', 'TRUNCATE', 'DELETE', 'ALTER', 'UPDATE', 'REPLACE', 'RENAME', 'GRANT', 'REVOKE'];

// A guard against accidents, not a security boundary
export function isDestructiveQuery(sql: string): boolean {
  const body = sql.replace(/^(?:\s+|\(|--(?:\s[^\n]*)?(?:\n|$)|#[^\n]*(?:\n|$)|\/\*(?!!)[\s\S]*?\*\/)+/, '').toUpperCase();
  // MySQL runs the contents of /*! ... */ comments
  if (body.startsWith('/*!')) return true;
  const first = body.match(/^[A-Z]+/)?.[0] ?? '';
  if (DESTRUCTIVE_KEYWORDS.includes(first)) return true;
  if (first === 'WITH') return /\b(UPDATE|DELETE)\b/.test(body);
  return /^CREATE\s+OR\s+REPLACE\b/.test(body);
}

export function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

// Turns a MySQL COLUMN_TYPE such as enum('a','it''s') into ["a", "it's"]
export function parseEnumValues(columnType: string): string[] {
  const matches = columnType.match(/'(?:''|\\.|[^'\\])*'/g) || [];
  return matches.map(m => m.slice(1, -1).replace(/''|\\(.)/g, (_, escaped) => escaped ?? "'"));
}
