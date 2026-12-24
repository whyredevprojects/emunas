// Finds where the lines of a Hebrew text are read in an automatic transcript.
//
// The transcripts garble quoted Hebrew, and in the English classes spell it in Latin letters, so
// words can't be compared. Both sides become a string of consonant sounds (the text as Ashkenazim
// read it), and a local alignment finds the stretches that sound alike.

/** Sounds: B b/v, P p/f, G, K, X ch, T, D, S sh, s s/z, C ts, L, M, N, R. `x` is a כ and `q` a ת without nikud. */
const SOUNDS = "BPGKXTDSsCLMNRxq";

const POINT = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/;
const DAGESH = "\u05bc";
const SIN = "\u05c2";
const VOWEL = /[\u05b0-\u05b8\u05bb]/;

const LETTERS: Readonly<Record<string, string>> = {
  ב: "B", פ: "P", ף: "P", ג: "G", ק: "K", ח: "X", ד: "D", ט: "T", ש: "S", ס: "s", ז: "s",
  צ: "C", ץ: "C", ל: "L", מ: "M", ם: "M", נ: "N", ן: "N", ר: "R",
};

const LATIN: Readonly<Record<string, string>> = {
  b: "B", v: "B", p: "P", f: "P", g: "G", k: "K", c: "K", q: "K", x: "K", d: "D", t: "T",
  s: "s", z: "s", j: "S", l: "L", m: "M", n: "N", r: "R",
};

/** The sounds of a text with nikud. Bracketed references (`[פרק ב׳]`) are not read out. */
export function soundsOfText(text: string): string {
  const plain = text.replace(/\[[^\]]*\]/g, "");
  let out = "";
  for (let i = 0; i < plain.length; ) {
    const c = plain[i]!;
    let j = i + 1;
    while (j < plain.length && POINT.test(plain[j]!)) j++;
    const points = plain.slice(i + 1, j);
    const dagesh = points.includes(DAGESH);
    if (c === "ו") out += !dagesh && VOWEL.test(points) ? "B" : "";
    else if (c === "כ" || c === "ך") out += dagesh ? "K" : "X";
    else if (c === "ת") out += dagesh ? "T" : "s";
    else if (c === "ש" && points.includes(SIN)) out += "s";
    else out += LETTERS[c] ?? "";
    i = j;
  }
  return out;
}

function soundsOfHebrewWord(word: string): string {
  return word
    .replace(/וו/g, "ב")
    .split("")
    .map((c) => (c === "כ" || c === "ך" ? "x" : c === "ת" ? "q" : (LETTERS[c] ?? "")))
    .join("");
}

function soundsOfLatinWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/tch|ch|kh/g, "X")
    .replace(/sh/g, "S")
    .replace(/tz|ts/g, "C")
    .replace(/ck/g, "K")
    .replace(/ph/g, "P")
    .replace(/th/g, "s")
    .split("")
    .map((c) => (/[A-Z]/.test(c) || c === "s" ? c : (LATIN[c] ?? "")))
    .join("");
}

/** The sounds of a transcript's text: Hebrew letters without nikud, or Latin ones. */
export function soundsOfSpeech(text: string): string {
  return text
    .split(/\s+/)
    .map((w) => (/[א-ת]/.test(w) ? soundsOfHebrewWord(w) : soundsOfLatinWord(w)))
    .join("");
}

/** A transcript as sounds, each with its time (spread evenly over its segment). */
export interface Speech {
  sounds: string;
  times: number[];
}

export function speechOf(segments: readonly (readonly [number, number, string])[]): Speech {
  let sounds = "";
  const times: number[] = [];
  for (const [start, end, text] of segments) {
    const s = soundsOfSpeech(text);
    for (let i = 0; i < s.length; i++) times.push(start + ((end - start) * (i + 0.5)) / s.length);
    sounds += s;
  }
  return { sounds, times };
}

const GAP = -2;
const SCORES = (() => {
  const n = SOUNDS.length;
  const m = new Int32Array(n * n).fill(-3);
  const set = (a: string, b: string, v: number) => {
    m[SOUNDS.indexOf(a) * n + SOUNDS.indexOf(b)] = v;
    m[SOUNDS.indexOf(b) * n + SOUNDS.indexOf(a)] = v;
  };
  for (const c of SOUNDS) set(c, c, 3);
  // Sounds that transcripts often swap.
  set("B", "P", 0); set("G", "K", 0); set("K", "X", 0); set("T", "D", 1); set("S", "s", 0);
  set("C", "s", 0); set("C", "T", -1); set("S", "C", -1); set("M", "N", 0);
  set("x", "X", 3); set("x", "K", 2); set("x", "G", -1); set("q", "T", 2); set("q", "s", 2); set("q", "D", 0);
  return m;
})();

const codes = (s: string): Uint8Array => Uint8Array.from(s, (c) => SOUNDS.indexOf(c));

/** A stretch of speech that sounds like part of a line. */
export interface Match {
  score: number;
  /** The part of the line, as offsets into its sounds. */
  from: number;
  to: number;
  /** The stretch of the speech, as offsets into its sounds. */
  start: number;
  end: number;
}

/** Every stretch of `speech` that matches part of `line` with at least `minScore`, best first, none overlapping. */
export function matchLine(line: string, speech: string, minScore: number): Match[] {
  const a = codes(line);
  const b = codes(speech);
  const w = b.length + 1;
  const n = SOUNDS.length;
  const h = new Int32Array((a.length + 1) * w);
  const best = new Int32Array(w);
  const bestRow = new Int32Array(w);
  for (let i = 1; i <= a.length; i++) {
    const row = i * w;
    const sc = a[i - 1]! * n;
    let left = 0;
    for (let j = 1; j < w; j++) {
      let v = h[row - w + j - 1]! + SCORES[sc + b[j - 1]!]!;
      const up = h[row - w + j]! + GAP;
      if (up > v) v = up;
      if (left + GAP > v) v = left + GAP;
      if (v < 0) v = 0;
      h[row + j] = v;
      left = v;
      if (v > best[j]!) {
        best[j] = v;
        bestRow[j] = i;
      }
    }
  }
  const ends = [...best.keys()].filter((j) => best[j]! >= minScore).sort((x, y) => best[y]! - best[x]! || x - y);
  const taken = new Uint8Array(w);
  const out: Match[] = [];
  for (const end of ends) {
    if (taken[end]) continue;
    const to = bestRow[end]!;
    let i = to;
    let j = end;
    for (let v = best[end]!; v > 0; v = h[i * w + j]!) {
      if (v === h[(i - 1) * w + j - 1]! + SCORES[a[i - 1]! * n + b[j - 1]!]!) {
        i--;
        j--;
      } else if (v === h[(i - 1) * w + j]! + GAP) i--;
      else j--;
    }
    if (taken.subarray(j + 1, end + 1).includes(1)) continue;
    taken.fill(1, j + 1, end + 1);
    out.push({ score: best[end]!, from: i, to, start: j, end });
  }
  return out;
}
