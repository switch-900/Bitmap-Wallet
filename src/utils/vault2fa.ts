import { actionRequires2FA } from './vault';

/** Return array of input outpoints (txid:vout) from a bitcoinjs-lib PSBT */
export function getPsbtInputOutpoints(psbt: any): string[] {
  try {
    const txIns: Array<{ hash: Buffer; index: number }> = psbt?.txInputs || psbt?.__CACHE?.__TX?.ins || [];
    return txIns.map((ti: any) => `${Buffer.from(ti.hash).reverse().toString('hex')}:${ti.index}`);
  } catch {
    return [];
  }
}

/** Given outpoints, returns those that trigger vault 2FA (i.e., any vaulted asset present) */
export async function outpointsRequiring2FA(outpoints: string[]): Promise<string[]> {
  try {
    if (!outpoints || outpoints.length === 0) return [];
    const needs = await actionRequires2FA(outpoints);
    return needs ? outpoints : [];
  } catch {
    return [];
  }
}

/** Convenience: perform both psbt input extraction and vaulted check */
export async function psbtRequires2FA(psbt: any): Promise<{ required: boolean; outpoints: string[] }> {
  const ops = getPsbtInputOutpoints(psbt);
  const needed = await outpointsRequiring2FA(ops);
  return { required: needed.length > 0, outpoints: needed };
}
