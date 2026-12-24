import type { SofaPriceTier } from './sofa-combo-pricing';

export type SofaQuickPreset = {
  id: string;
  label: string;
  modules: string[];
  sortOrder?: number;
  active?: boolean;
  defaultTier?: SofaPriceTier;
};

export const DEFAULT_SOFA_QUICK_PRESETS: SofaQuickPreset[] = [
  { id: '1S',       label: '1-Seater',                modules: ['1A(LHF)', '1A(RHF)'] },
  { id: '2S',       label: '2-Seater',                modules: ['2A(LHF)', '2A(RHF)'] },
  { id: '3S-L',     label: '3-Seater (1+2)',          modules: ['1A(LHF)', '2A(RHF)'] },
  { id: '3S-R',     label: '3-Seater (2+1)',          modules: ['2A(LHF)', '1A(RHF)'] },
  { id: '2+L-L',    label: '2 + L (chaise left)',     modules: ['L(LHF)', '2A(RHF)'] },
  { id: '2+L-R',    label: '2 + L (chaise right)',    modules: ['2A(LHF)', 'L(RHF)'] },
  { id: '3+L-L',    label: '3 + L (chaise left)',     modules: ['L(LHF)', '1NA', '2A(RHF)'] },
  { id: '3+L-R',    label: '3 + L (chaise right)',    modules: ['2A(LHF)', '1NA', 'L(RHF)'] },
  { id: '2WC',      label: '2-Seater + Console',      modules: ['1A(LHF)', 'Console', '1A(RHF)'] },
  { id: 'CORNER-L', label: 'Corner (LHF)',            modules: ['1A(LHF)', 'CNR', '2A(RHF)'] },
  { id: 'CORNER-R', label: 'Corner (RHF)',            modules: ['2A(LHF)', 'CNR', '1A(RHF)'] },
];

export const resolveSofaQuickPresets = (
  stored: SofaQuickPreset[] | undefined,
): SofaQuickPreset[] => {
  if (!stored || stored.length === 0) return DEFAULT_SOFA_QUICK_PRESETS;
  return [...stored]
    .filter((p) => p.active !== false && p.modules.length > 0 && p.id.trim())
    .sort((a, b) => {
      const ao = a.sortOrder ?? 1e6;
      const bo = b.sortOrder ?? 1e6;
      return ao - bo;
    });
};
