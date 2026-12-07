// Your own investing numbers. Kept on this device in static mode; shared math lives in ./bid.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { DEFAULT_INVESTOR, rescoreLot, type Investor } from './bid';
import type { Lot } from './types';

export { DEFAULT_INVESTOR, type Investor };
const KEY = 'kd.investor';

export async function readInvestor(): Promise<Investor> {
  try { const v = await AsyncStorage.getItem(KEY); return v ? { ...DEFAULT_INVESTOR, ...JSON.parse(v) } : DEFAULT_INVESTOR; }
  catch { return DEFAULT_INVESTOR; }
}
export async function writeInvestor(p: Partial<Investor>) {
  const next = { ...(await readInvestor()), ...p };
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

/** Same formula as the scraper (bid.py), with your margin and closing costs instead of the defaults. */
export function rescore(l: Lot, inv: Investor): Lot {
  return rescoreLot(l, inv);
}
