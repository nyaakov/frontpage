// Tiny auto-escaping HTML template tag. Every interpolated value is escaped unless it is
// itself the result of `h` (or wrapped with `raw`). Arrays are rendered and concatenated.

export class Safe {
  s: string;
  constructor(s: string) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

/** Marks a string as already-safe HTML. Only use on trusted, constant markup. */
export const raw = (s: string) => new Safe(s);

function render(v: unknown): string {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(String(v));
}

export function h(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Safe(out);
}
