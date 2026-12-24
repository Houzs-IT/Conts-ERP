import { normalizeCompartmentCode } from './sofa-build';

export function remarkSlug(remark: string): string {
  return (remark ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function oneShotSofaCode(modelCode: string, compartment: string, slug: string, n = 1): string {
  const raw = `${compartment}-${slug}${n > 1 ? `-${n}` : ''}`;
  return `${(modelCode ?? '').trim()}-${normalizeCompartmentCode(raw)}`.toUpperCase();
}

export function oneShotSimpleCode(baseCode: string, slug: string, n = 1): string {
  return `${(baseCode ?? '').trim()}-${slug}${n > 1 ? `-${n}` : ''}`;
}

export function buildOneShotName(baseName: string, remark: string): string {
  const r = (remark ?? '').trim();
  return r ? `${baseName} (${r})` : baseName;
}
