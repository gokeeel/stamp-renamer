import { Gathered, NumberType, Source, SYSTEMS } from './systems';
export type { Gathered, NumberType, Source } from './systems';

export interface Match {
  system: string; number: string; numberType: NumberType; state: string;
  fields: Record<string, string>; from: Source;
}

/** Every stamp number found in the gathered texts, one entry per distinct number (first source wins). */
export function findMatches(gathered: Gathered[]): Match[] {
  const out = new Map<string, Match>();
  for (const g of gathered) {
    for (const s of SYSTEMS) {
      for (const f of s.find(g)) {
        const prev = out.get(f.number);
        if (!prev) out.set(f.number, { system: s.name, numberType: s.numberType, from: g.from, ...f });
        else prev.fields = { ...f.fields, ...prev.fields }; // a later source may add fields (e.g. QR after text)
      }
    }
  }
  return [...out.values()];
}
