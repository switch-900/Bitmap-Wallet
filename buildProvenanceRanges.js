/**
 * Build provenance sat-range data from TXIDs using mempool.space + ordinals.com
 * Usage:
 *   node buildProvenanceRanges.js pizza ca07... silkroad f1ab... c9d0...
 */

import fs from "fs/promises";
import fetch from "node-fetch";

/* ---------- Utility Functions ---------- */

async function delay(ms) {
  return new Promise(res => setTimeout(res, ms));
}

function parseSatRange(html) {
  const startMatch = html.match(/<dt>start<\/dt><dd>(\d+)<\/dd>/);
  const endMatch   = html.match(/<dt>end<\/dt><dd>(\d+)<\/dd>/);
  if (!startMatch || !endMatch) return null;
  return [BigInt(startMatch[1]), BigInt(endMatch[1])];
}

function mergeRanges(ranges) {
  if (!ranges.length) return [];
  ranges.sort((a,b)=> (a[0] < b[0] ? -1 : 1));
  const merged = [ranges[0]];
  for (let i=1;i<ranges.length;i++){
    const [s,e] = ranges[i];
    const last = merged[merged.length-1];
    if (s <= last[1] + 1n) last[1] = e > last[1] ? e : last[1];
    else merged.push([s,e]);
  }
  return merged;
}

/* ---------- Core Builder ---------- */

async function getInputRanges(txid) {
  console.log(`→ Fetching inputs for ${txid}`);
  const tx = await fetch(`https://mempool.space/api/tx/${txid}`).then(r=>r.json());
  const ranges = [];

  for (const vin of tx.vin) {
    const url = `https://ordinals.com/utxo/${vin.txid}:${vin.vout}`;
    console.log(`   ↳ ${url}`);
    try {
      const res = await fetch(url, { headers: { "User-Agent": "RareSatEngine/1.0" }});
      const html = await res.text();
      const range = parseSatRange(html);
      if (range) ranges.push(range);
    } catch (err) {
      console.warn(`   ⚠️ Failed for ${vin.txid}:${vin.vout}`, err.message);
    }
    await delay(300); // be polite to ordinals.com
  }
  return mergeRanges(ranges);
}

/* ---------- Main Entry ---------- */

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.log("Usage: node buildProvenanceRanges.js <label> <txid1> [txid2 ...]");
    process.exit(1);
  }

  const label = args[0];
  const txids = args.slice(1);

  const allRanges = [];
  for (const txid of txids) {
    const ranges = await getInputRanges(txid);
    allRanges.push(...ranges);
  }

  const merged = mergeRanges(allRanges);
  const filePath = `./src/popup/RareSats/provenance-data/${label}.json`;
  await fs.mkdir("./src/popup/RareSats/provenance-data", { recursive: true });
  
  // Convert BigInt to string for JSON serialization
  const jsonData = merged.map(([start, end]) => [start.toString(), end.toString()]);
  await fs.writeFile(filePath, JSON.stringify(jsonData, null, 2));

  console.log(`✅ Saved ${merged.length} merged ranges → ${filePath}`);
}

main();
