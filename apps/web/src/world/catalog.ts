import { Catalog } from '@offivelle/protocol';
import raw from '../../../../world/catalog.json';

/** Every department and position you can hire into (world/catalog.json — same file the daemon uses). */
export const catalog: Catalog = Catalog.parse(raw);

const FIRST_NAMES = [
  'Ava',
  'Noah',
  'Mia',
  'Leo',
  'Zara',
  'Omar',
  'Lina',
  'Kai',
  'Sara',
  'Yusuf',
  'Nora',
  'Ethan',
  'Aria',
  'Rami',
  'Maya',
  'Elias',
  'Hana',
  'Theo',
  'Layla',
  'Adam',
  'Iris',
  'Sami',
  'Dana',
  'Luca',
  'Rose',
  'Ilan',
  'Nia',
  'Ezra',
];

export function suggestName(taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const free = FIRST_NAMES.filter((n) => !used.has(n.toLowerCase()));
  const pool = free.length > 0 ? free : FIRST_NAMES;
  return pool[Math.floor(Math.random() * pool.length)] as string;
}
