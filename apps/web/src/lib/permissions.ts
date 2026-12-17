import type { TFunction } from 'i18next';
import { MODULES, type Module } from '@bessma/shared';

/** Human label for a permission key, e.g. "finance.manage" → "Finance · Gérer". */
export function permLabel(t: TFunction, p: string): string {
  const [m, action] = p.split('.');
  if (m && action && (MODULES as readonly string[]).includes(m)) return `${t(`modules.${m as Module}`)} · ${t(`access.${action}`)}`;
  return t(`permExtra.${p.replace('.', '_')}`, { defaultValue: p });
}
