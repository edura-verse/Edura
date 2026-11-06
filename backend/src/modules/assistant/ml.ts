// The "trained" algorithm behind the assistant. No dependencies, no model file: training is
// just indexing the example phrases, so it runs at startup in milliseconds.

type Vec = Map<string, number>;

const tf = (terms: string[]) => {
  const c = new Map<string, number>();
  for (const t of terms) c.set(t, (c.get(t) ?? 0) + 1);
  return c;
};

/**
 * Intent classifier: TF-IDF over character n-grams, then the most similar training phrase per label
 * (cosine). ponytail: nearest-neighbour rather than a fitted linear model because each intent mixes
 * three languages/scripts (an average would blur them); revisit if phrases exceed a few thousand.
 */
export class Knn {
  private readonly idf = new Map<string, number>();
  private readonly unseen: number;
  private readonly docs: { label: string; vec: Vec }[];

  constructor(
    examples: { label: string; terms: string[] }[],
    /** Extra weight per term (e.g. concept tokens count more than one character n-gram). */
    private readonly boost: (term: string) => number,
  ) {
    const df = new Map<string, number>();
    for (const e of examples) for (const t of new Set(e.terms)) df.set(t, (df.get(t) ?? 0) + 1);
    const n = examples.length;
    for (const [t, d] of df) this.idf.set(t, Math.log((n + 1) / (d + 1)) + 1);
    this.unseen = Math.log(n + 1) + 1;
    this.docs = examples.map((e) => ({ label: e.label, vec: this.vector(e.terms) }));
  }

  /** L2-normalised TF-IDF. Terms never seen in training count at full weight, so gibberish scores low. */
  private vector(terms: string[]): Vec {
    const v: Vec = new Map();
    let norm = 0;
    for (const [t, f] of tf(terms)) {
      const w = (1 + Math.log(f)) * (this.idf.get(t) ?? this.unseen) * this.boost(t);
      v.set(t, w);
      norm += w * w;
    }
    const s = Math.sqrt(norm) || 1;
    for (const [t, w] of v) v.set(t, w / s);
    return v;
  }

  /** Best similarity (0..1) per label, highest first. */
  rank(terms: string[]): { label: string; score: number }[] {
    const q = this.vector(terms);
    const best = new Map<string, number>();
    for (const d of this.docs) {
      let dot = 0;
      for (const [t, w] of q) dot += w * (d.vec.get(t) ?? 0);
      if (dot > (best.get(d.label) ?? 0)) best.set(d.label, dot);
    }
    return [...best].map(([label, score]) => ({ label, score })).sort((a, b) => b.score - a.score);
  }
}
