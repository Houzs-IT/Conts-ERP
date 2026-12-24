import type { CSSProperties } from 'react';

export const FROZEN_LINE_STYLE: CSSProperties = {
  opacity: 0.6,
  filter: 'grayscale(1)',
  background: 'rgba(0, 0, 0, 0.035)',
  borderRadius: 8,
};

export const FROZEN_LINE_LABEL_STYLE: CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: '.04em',
  textTransform: 'uppercase',
  color: '#6b6f66',
  marginRight: 'auto',
};

export const FROZEN_LINE_LABEL = 'On a Delivery Order / Invoice — locked';
