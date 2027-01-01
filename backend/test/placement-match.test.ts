import { describe, expect, it } from 'vitest';
import {
  matchPlaces,
  norm,
  type Pick,
  type Places,
  whyNotPlaced,
} from '../src/modules/people/application/placement-match.js';

const places: Places = {
  campuses: [
    { id: 'main', name: 'Main Campus' },
    { id: 'city', name: 'City Campus' },
  ],
  classes: [
    { id: 'g5a', campusId: 'main', name: 'Grade 5 A', section: 'Primary' },
    { id: 'g5b', campusId: 'main', name: 'Grade 5 B', section: 'Primary' },
    { id: 'g9', campusId: 'main', name: 'Grade 9', section: 'Secondary' },
    { id: 'c6a', campusId: 'city', name: 'Grade 6 A', section: 'Primary' },
  ],
};
const w = (className: string, section: string, campus: string) => ({ className, section, campus });

describe('matching class, section and campus', () => {
  it('ignores case, spaces, dashes and "Class" vs "Grade"', () => {
    expect(norm('  CLASS-5   a ')).toBe('grade 5 a');
    expect(norm('Grade5')).toBe('grade 5');
  });

  it('reads the section as an Edura section, or as a letter', async () => {
    const m = await matchPlaces(
      [
        w('grade 9', 'secondary', 'main campus'),
        w('Class 5', 'b', 'MAIN CAMPUS'),
        w('Grade 6', 'A', 'City Campus'),
      ],
      places,
      null,
      null,
    );
    expect(m.map((x) => [x.classId, x.how])).toEqual([
      ['g9', 'exact'],
      ['g5b', 'letter'],
      ['c6a', 'letter'],
    ]);
  });

  it('uses the selected campus when the cell is blank, and resolves each distinct value once', async () => {
    const asked: string[] = [];
    const pick: Pick = async (entry) => {
      asked.push(entry);
      return null;
    };
    const m = await matchPlaces(
      Array.from({ length: 500 }, () => w('Grade 5 A', '', '')).concat([w('Grde 5 A', '', '')]),
      places,
      'main',
      pick,
    );
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ campusId: 'main', classId: 'g5a', how: 'exact' });
    expect(asked).toEqual(['Grde 5 A']); // only the odd spelling reaches the AI, once
  });

  it('lets the AI pick by number, and treats anything else as not matched', async () => {
    const byNumber: Pick = async (_entry, options) => options.indexOf('Grade 5 B (Primary)') + 1;
    const [ai] = await matchPlaces([w('panchvi B', '', 'Main Campus')], places, null, byNumber);
    expect(ai).toMatchObject({ classId: 'g5b', how: 'ai' });

    const nothing: Pick = async () => null;
    const [none] = await matchPlaces([w('Grade 12', '', 'Main Campus')], places, null, nothing);
    expect(none).toMatchObject({ classId: null, how: 'none' });

    const [noCampus] = await matchPlaces([w('Grade 5 A', '', 'Lahore')], places, null, null);
    expect(noCampus).toMatchObject({ campusId: null, classId: null, how: 'none' });
  });

  it('asks about a misspelt campus against the campus list', async () => {
    const pick: Pick = async (entry, options) =>
      entry === 'Mian Campus' ? options.indexOf('Main Campus') + 1 : null;
    const [m] = await matchPlaces([w('Grade 5 A', '', 'Mian Campus')], places, null, pick);
    expect(m).toMatchObject({ campusId: 'main', classId: 'g5a', how: 'ai' });
  });

  it('never puts a named section into another one', async () => {
    // "Grade 6" has only section A at City Campus: "B" is not it (QA round 2, issue 11).
    const only: Pick = async (_e, options) => options.findIndex((o) => o.startsWith('Grade 6')) + 1;
    const [m] = await matchPlaces([w('Grade 6', 'B', 'City Campus')], places, null, only);
    expect(m).toMatchObject({ classId: null, how: 'none' });
  });

  it('says why a row has no class', () => {
    expect(whyNotPlaced(w('Grade 6', 'B', 'City Campus'), places)).toBe(
      "section 'B' does not exist for class 'Grade 6' in City Campus",
    );
    expect(whyNotPlaced(w('Grade 2', 'A', ''), places)).toBe(
      "class 'Grade 2' section 'A' does not exist",
    );
    expect(whyNotPlaced(w('Grade 2', '', ''), places)).toBe("class 'Grade 2' does not exist");
    expect(whyNotPlaced(w('Grade 9', '', 'Lahore'), places)).toBe("campus 'Lahore' does not exist");
    expect(whyNotPlaced(w('Grade 5', 'B', ''), places)).toBe(
      "no Edura class is chosen for 'Grade 5 B'",
    );
  });
});
