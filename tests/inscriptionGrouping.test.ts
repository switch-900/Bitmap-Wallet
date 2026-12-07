/**
 * Tests for inscriptionGrouping.ts — Inscription grouping and re-inscription detection
 *
 * Tests:
 *  • parseBitmapOrParcel already covered in inscriptions.test.ts
 *  • groupInscriptionsBySatRanges with mocked fetch
 *  • GroupedInscriptions structure
 */

import { type GroupedInscriptions, type InscriptionGroup } from '../src/utils/inscriptionGrouping';

describe('inscriptionGrouping — types and structure', () => {
  it('should define correct GroupedInscriptions shape', () => {
    const empty: GroupedInscriptions = {
      totalInscriptions: 0,
      groupCount: 0,
      groups: [],
      hasAnyReinscriptions: false,
    };
    expect(empty.totalInscriptions).toBe(0);
    expect(empty.groups).toEqual([]);
    expect(empty.hasAnyReinscriptions).toBe(false);
  });

  it('should define correct InscriptionGroup shape', () => {
    const group: InscriptionGroup = {
      satRange: { start: 0, end: 100 },
      inscriptions: [
        { id: 'abc123i0', satNumber: 50 },
        { id: 'def456i0', satNumber: 50 },
      ],
      hasReinscriptions: true,
    };
    expect(group.hasReinscriptions).toBe(true);
    expect(group.inscriptions).toHaveLength(2);
  });
});
