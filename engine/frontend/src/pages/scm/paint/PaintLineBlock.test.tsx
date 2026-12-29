import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PAINTING, SKU_COVERS_KEY, type MaterialFormula } from '../../../vendor/shared/material-formula';
import { newPaintRow } from './paintLineDraft';
import { PaintLineBlock } from './PaintLineBlock';
import type { PaintCatalog } from './paintLineTypes';

const { measurements, formulas: [paintFormula] } = DEFAULT_PAINTING;
const nipponFormula: MaterialFormula = { ...paintFormula, id: 'nippon', parts: [{ sign: '+', key: 'wall' }, { sign: '/', key: SKU_COVERS_KEY }] };
const paintOf = (key: string, name: string, formulaId: string) => ({ key, name, formulaId, coveragePerLitre: 112, tins: [] });
const catalog: PaintCatalog = {
  paints: [paintOf('easywash', 'Easywash', 'paint'), paintOf('nippon', 'Nippon', 'nippon')],
  pieces: [],
  canSeeCosts: false,
  paintingCodes: [],
  rawMaterialCount: 2,
  settings: { measurements, formulas: [paintFormula, nipponFormula] },
};

describe('PaintLineBlock', () => {
  it('shows each paint only the numbers its formula uses', () => {
    const rows = catalog.paints.map(({ key }, position) => newPaintRow(position, key, { measurements, formula: paintFormula }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PaintLineBlock
          lineName="Painting" draft={{ isCalculated: true, rows }} catalog={catalog} closedBy={null} canEdit unlistedTins={[]}
          onChange={() => undefined} takeRowId={() => 3}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText('Easywash: Doors and windows')).toBeTruthy();
    expect(screen.getByLabelText('Easywash: Coats')).toBeTruthy();
    expect(screen.getByLabelText('Nippon: Wall')).toBeTruthy();
    expect(screen.queryByLabelText('Nippon: Doors and windows')).toBeNull();
    expect(screen.queryByLabelText('Nippon: Coats')).toBeNull();
  });
});
