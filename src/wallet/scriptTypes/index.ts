/**
 * wallet/scriptTypes — registry of the address types the wallet supports.
 *
 * To add an address type, see README.md in this directory.
 */

import type { ScriptType } from '../types';
import type { ScriptTypeHandler } from './types';
import { p2trHandler } from './p2tr';

export type { ScriptTypeHandler, DerivedOutput, MessageScheme } from './types';

const HANDLERS: Record<ScriptType, ScriptTypeHandler> = {
  p2tr: p2trHandler,
};

/** Handler for a script type. Throws for a type the wallet does not know. */
export function getHandler(scriptType: ScriptType): ScriptTypeHandler {
  const handler = HANDLERS[scriptType];
  if (!handler) throw new Error(`Unsupported script type: ${String(scriptType)}`);
  return handler;
}

/** Every registered handler. */
export function getAllHandlers(): ScriptTypeHandler[] {
  return Object.values(HANDLERS);
}

/** The handler whose outputs look like this scriptPubKey, or null. */
export function findHandlerForScript(script: Buffer | undefined | null): ScriptTypeHandler | null {
  if (!script) return null;
  for (const handler of getAllHandlers()) {
    if (handler.matchesScript(script)) return handler;
  }
  return null;
}
