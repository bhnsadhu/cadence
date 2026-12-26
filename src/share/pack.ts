/**
 * Packs whole numbers into as few letters as it can. It learns on the way: what came often before
 * takes less room the next time (this is arithmetic coding). Writing and reading go through the
 * same steps, so one description of a format does both: pass a value to write it, leave it out to
 * read it.
 */
export class Pack {
  readonly reading: boolean;
  private bytes: number[] = [];
  private at = 0;
  /** The part of all possible messages that is still open. */
  private low = 0;
  private high = 0xffffffff;
  /** Where in there the message that is being read lies. */
  private here = 0;
  /** How often each question was answered with no and with yes. */
  private counts = new Map<string, [no: number, yes: number]>();

  constructor(bytes?: number[]) {
    this.reading = bytes !== undefined;
    if (!bytes) return;
    this.bytes = bytes;
    for (let i = 0; i < 4; i++) this.here = this.here * 256 + this.next();
  }

  private next(): number {
    return this.bytes[this.at++] ?? 0;
  }

  /** One yes or no. `odds` is how likely a yes is, out of 65536. */
  private bit(odds: number, yes?: boolean): boolean {
    const split = this.low + Math.floor(((this.high - this.low) * odds) / 65536);
    const answer = yes ?? this.here <= split;
    if (answer) this.high = split;
    else this.low = split + 1;
    while (((this.low ^ this.high) >>> 24) === 0) {
      if (this.reading) this.here = ((this.here << 8) | this.next()) >>> 0;
      else this.bytes.push(this.high >>> 24);
      this.low = (this.low << 8) >>> 0;
      this.high = ((this.high << 8) | 255) >>> 0;
    }
    return answer;
  }

  /** A yes or no that tends to be answered the same way each time `name` comes up. */
  flag(name: string, yes?: boolean): boolean {
    let c = this.counts.get(name);
    if (!c) this.counts.set(name, (c = [0.4, 0.4]));
    const answer = this.bit(Math.min(65000, Math.max(536, Math.round((65536 * c[1]) / (c[0] + c[1])))), yes);
    c[answer ? 1 : 0]++;
    return answer;
  }

  /** A number of so many bits, where some come up more often than others. */
  pick(name: string, bits: number, value?: number): number {
    let node = 1;
    for (let i = bits - 1; i >= 0; i--) node = node * 2 + Number(this.flag(`${name} ${node}`, value === undefined ? undefined : ((value >> i) & 1) === 1));
    return node - (1 << bits);
  }

  /** A number of so many bits, where all are as likely. */
  even(bits: number, value?: number): number {
    let v = 0;
    for (let i = bits - 1; i >= 0; i--) v = v * 2 + Number(this.bit(32768, value === undefined ? undefined : ((value >> i) & 1) === 1));
    return v;
  }

  /** Any number from 0 to 8190. Small ones take less room. */
  count(name: string, value?: number): number {
    const v = value === undefined ? undefined : value + 1;
    let size = 0;
    while (size < 12 && this.flag(`${name} over ${size}`, v === undefined ? undefined : v >> (size + 1) > 0)) size++;
    if (size === 0) return 0;
    const first = Number(this.flag(`${name} half ${size}`, v === undefined ? undefined : ((v >> (size - 1)) & 1) === 1));
    const rest = this.even(size - 1, v === undefined ? undefined : v & ((1 << (size - 1)) - 1));
    return (1 << size) + (first << (size - 1)) + rest - 1;
  }

  /** The same for numbers that can be below zero. */
  signed(name: string, value?: number): number {
    const v = this.count(name, value === undefined ? undefined : value > 0 ? value * 2 - 1 : -value * 2);
    return v % 2 ? (v + 1) / 2 : 0 - v / 2;
  }

  /** Ends the message with as few bytes as will still be read the same. */
  finish(): number[] {
    for (let keep = 1; keep <= 4; keep++) {
      const unit = 256 ** (4 - keep);
      const end = Math.ceil(this.low / unit) * unit;
      if (end > this.high) continue;
      for (let i = 3; i > 3 - keep; i--) this.bytes.push(Math.floor(end / 256 ** i) % 256);
      break;
    }
    return this.bytes;
  }
}

const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Writes bytes with letters and digits only. Dashes and dots at the end of a link get lost in chats. */
export function toLetters(bytes: number[]): string {
  const all = [...bytes, ...checksum(bytes)];
  let n = BigInt(`0x1${all.map((b) => b.toString(16).padStart(2, "0")).join("")}`);
  let out = "";
  for (; n > 0n; n /= 62n) out = LETTERS[Number(n % 62n)] + out;
  return out;
}

/** The bytes again, or null when a letter is missing or wrong. */
export function fromLetters(text: string): number[] | null {
  if (!/^[0-9A-Za-z]{4,4000}$/.test(text)) return null;
  let n = 0n;
  for (const c of text) n = n * 62n + BigInt(LETTERS.indexOf(c));
  const hex = n.toString(16);
  if (hex[0] !== "1" || hex.length % 2 === 0) return null;
  const all = (hex.slice(1).match(/../g) ?? []).map((h) => parseInt(h, 16));
  const bytes = all.slice(0, -2);
  const sum = checksum(bytes);
  return all.length > 2 && sum[0] === all.at(-2) && sum[1] === all.at(-1) ? bytes : null;
}

function checksum(bytes: number[]): [number, number] {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  h = (h ^ (h >>> 16)) & 0xffff;
  return [h >> 8, h & 255];
}
