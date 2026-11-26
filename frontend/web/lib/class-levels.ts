/** The class ladder promotion climbs (index = classes.level); mirrors the backend CLASS_LEVELS. */
export const CLASS_LEVELS = [
  'PG',
  'Nursery',
  'KG',
  ...Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`),
];
export const levelOptions = CLASS_LEVELS.map((label, i) => ({ value: String(i), label }));
