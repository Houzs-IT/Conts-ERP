import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { DESCRIPTION_2_LABEL, VariantDescription } from './VariantDescription';

afterEach(cleanup);

const SOFA = { fabricCode: 'PC151-12', seatHeight: '28"', legHeight: 'DEFAULT' };

describe('the variant summary carries its label', () => {
  test('the label is exactly the word the rest of the system uses', () => {
    const labels = readFileSync(
      resolve(process.cwd(), 'src/pages/scm-v2/so-audit-labels.ts'),
      'utf8',
    );
    expect(labels).toContain(`description2: '${DESCRIPTION_2_LABEL}'`);
    expect(DESCRIPTION_2_LABEL).toBe('Description 2');
  });

  test('a line with variants renders the label AND the summary', () => {
    render(
      <VariantDescription
        itemCode="9028-1A(LHF)"
        itemGroup="sofa"
        variants={SOFA}
        description={null}
      />,
    );
    expect(screen.getByText(DESCRIPTION_2_LABEL)).toBeTruthy();
    expect(screen.getByText('PC151-12 / SEAT 28" / LEG DEFAULT')).toBeTruthy();
  });

  test('a line with no variants is still a labelled field, reading Standard', () => {
    render(
      <VariantDescription itemCode="ACC-01" itemGroup="accessory" variants={null} description={null} />,
    );
    expect(screen.getByText(DESCRIPTION_2_LABEL)).toBeTruthy();
    expect(screen.getByText('Standard')).toBeTruthy();
  });

  test('the stored description still renders above it, unlabelled and unchanged', () => {
    render(
      <VariantDescription
        itemCode="9028-1A(LHF)"
        itemGroup="sofa"
        variants={SOFA}
        description="9028 SOFA"
      />,
    );
    expect(screen.getByText('9028 SOFA')).toBeTruthy();
    expect(screen.getByText(DESCRIPTION_2_LABEL)).toBeTruthy();
  });
});

describe('the transfer pickers render through the shared component', () => {
  const PICKERS = [
    'src/pages/scm-v2/ConsignmentNoteFromOrder.tsx',
    'src/pages/scm-v2/ConsignmentReturnFromNote.tsx',
    'src/pages/scm-v2/DeliveryOrderFromSo.tsx',
    'src/pages/scm-v2/DeliveryReturnFromDo.tsx',
    'src/pages/scm-v2/GrnFromPo.tsx',
    'src/pages/scm-v2/PurchaseConsignmentReceiveFromOrder.tsx',
    'src/pages/scm-v2/PurchaseConsignmentReturnFromReceive.tsx',
    'src/pages/scm-v2/PurchaseInvoiceFromGrn.tsx',
    'src/pages/scm-v2/PurchaseOrderFromSo.tsx',
    'src/pages/scm-v2/SalesInvoiceFromDo.tsx',
  ];

  for (const p of PICKERS) {
    test(`${p} uses VariantDescription`, () => {
      const src = readFileSync(resolve(process.cwd(), p), 'utf8');
      expect(src).toContain('VariantDescription');
    });
  }

  test('the mobile convert wizard uses the same WORD, spelled its own way', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/mobile/MobileConvertWizard.tsx'), 'utf8');
    expect(src).toContain('DESCRIPTION_2_LABEL');
    expect(
      /Description 2['"]/.test(src),
      'MobileConvertWizard has re-grown a hand-typed "Description 2"',
    ).toBe(false);
  });
});
