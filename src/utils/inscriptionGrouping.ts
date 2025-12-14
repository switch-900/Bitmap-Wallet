/**
 * Inscription Grouping Utilities
 * 
 * Groups inscriptions based on their sat ranges to correctly identify:
 * - Multiple inscriptions in the same UTXO
 * - Re-inscriptions (multiple inscriptions on the same sat)
 * - Parent-child relationships
 */

export interface InscriptionWithRange {
  id: string;
  sat?: bigint;
  satNumber?: number;
  number?: number;
  contentType?: string;
}

export interface SatRange {
  start: number;
  end: number;
}

export interface InscriptionGroup {
  // The sat range this group occupies
  satRange: SatRange;
  // All inscriptions that are on sats within this range
  inscriptions: InscriptionWithRange[];
  // True if multiple inscriptions share the exact same sat (re-inscriptions)
  hasReinscriptions: boolean;
  // Grouped by exact sat number (for re-inscriptions on same sat)
  bySat?: Map<number, InscriptionWithRange[]>;
}

export interface GroupedInscriptions {
  // Total number of inscriptions
  totalInscriptions: number;
  // Number of unique sat ranges with inscriptions
  groupCount: number;
  // Groups of inscriptions by sat range
  groups: InscriptionGroup[];
  // True if any inscriptions are re-inscriptions
  hasAnyReinscriptions: boolean;
}

/**
 * Fetch inscription metadata including sat number from ordinals.com
 */
export async function fetchInscriptionSatNumber(inscriptionId: string): Promise<{ sat?: number; number?: number; contentType?: string } | null> {
  try {
    const response = await fetch(`https://ordinals.com/inscription/${inscriptionId}`);
    if (!response.ok) return null;
    
    const html = await response.text();
    
    // Extract sat number
    const satMatch = html.match(/sat<\/dt>\s*<dd[^>]*><a[^>]*>(\d+)/i);
    const sat = satMatch ? Number(satMatch[1]) : undefined;
    
    // Extract inscription number
    const numberMatch = html.match(/inscription (\d+)/i);
    const number = numberMatch ? Number(numberMatch[1]) : undefined;
    
    // Extract content type
    const contentTypeMatch = html.match(/content type<\/dt>\s*<dd[^>]*>([^<]+)/i);
    const contentType = contentTypeMatch ? contentTypeMatch[1].trim() : undefined;
    
    return { sat, number, contentType };
  } catch (err) {
    console.error('Failed to fetch inscription sat number:', err);
    return null;
  }
}

/**
 * Find which sat range contains a given sat number
 */
function findRangeForSat(satNumber: number, satRanges: Array<[number, number]>): SatRange | null {
  for (const [start, end] of satRanges) {
    if (satNumber >= start && satNumber < end) {
      return { start, end };
    }
  }
  return null;
}

/**
 * Group inscriptions by their sat ranges and identify re-inscriptions
 * 
 * @param inscriptionIds - Array of inscription IDs
 * @param satRanges - UTXO sat ranges from ordinals.com
 * @returns Grouped inscriptions with re-inscription detection
 */
export async function groupInscriptionsBySatRanges(
  inscriptionIds: string[],
  satRanges: Array<[number, number]>
): Promise<GroupedInscriptions> {
  if (!inscriptionIds.length || !satRanges.length) {
    return {
      totalInscriptions: inscriptionIds.length,
      groupCount: 0,
      groups: [],
      hasAnyReinscriptions: false,
    };
  }

  // Fetch sat numbers for all inscriptions in parallel
  const inscriptionsWithMeta = await Promise.all(
    inscriptionIds.map(async (id) => {
      const meta = await fetchInscriptionSatNumber(id);
      return {
        id,
        sat: meta?.sat !== undefined ? BigInt(meta.sat) : undefined,
        satNumber: meta?.sat,
        number: meta?.number,
        contentType: meta?.contentType,
      };
    })
  );

  // Group by sat range
  const rangeMap = new Map<string, InscriptionGroup>();

  for (const inscription of inscriptionsWithMeta) {
    if (inscription.satNumber === undefined) {
      // Can't group without sat number - create orphan group
      const key = 'unknown';
      if (!rangeMap.has(key)) {
        rangeMap.set(key, {
          satRange: { start: 0, end: 0 },
          inscriptions: [],
          hasReinscriptions: false,
        });
      }
      rangeMap.get(key)!.inscriptions.push(inscription);
      continue;
    }

    const range = findRangeForSat(inscription.satNumber, satRanges);
    if (!range) {
      console.warn(`Inscription ${inscription.id} sat ${inscription.satNumber} not found in UTXO sat ranges`);
      continue;
    }

    const key = `${range.start}-${range.end}`;
    if (!rangeMap.has(key)) {
      rangeMap.set(key, {
        satRange: range,
        inscriptions: [],
        hasReinscriptions: false,
        bySat: new Map(),
      });
    }

    const group = rangeMap.get(key)!;
    group.inscriptions.push(inscription);

    // Track by exact sat for re-inscription detection
    if (!group.bySat!.has(inscription.satNumber)) {
      group.bySat!.set(inscription.satNumber, []);
    }
    group.bySat!.get(inscription.satNumber)!.push(inscription);
  }

  // Detect re-inscriptions (multiple inscriptions on same sat)
  let hasAnyReinscriptions = false;
  for (const group of rangeMap.values()) {
    if (group.bySat) {
      for (const satsInscriptions of group.bySat.values()) {
        if (satsInscriptions.length > 1) {
          group.hasReinscriptions = true;
          hasAnyReinscriptions = true;
        }
      }
    }
  }

  const groups = Array.from(rangeMap.values());

  return {
    totalInscriptions: inscriptionIds.length,
    groupCount: groups.length,
    groups,
    hasAnyReinscriptions,
  };
}

/**
 * Format inscription group for display
 */
export function formatInscriptionGroup(group: InscriptionGroup): string {
  const rangeStr = `Sats ${group.satRange.start.toLocaleString()} - ${group.satRange.end.toLocaleString()}`;
  const count = group.inscriptions.length;
  
  if (group.hasReinscriptions) {
    const reinscriptionCount = Array.from(group.bySat?.values() || [])
      .filter(list => list.length > 1).length;
    return `${rangeStr} (${count} inscriptions, ${reinscriptionCount} re-inscribed sats)`;
  }
  
  return `${rangeStr} (${count} inscription${count > 1 ? 's' : ''})`;
}
