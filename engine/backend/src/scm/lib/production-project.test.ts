import { expect, it } from 'vitest';
import { projectIdsOfOrders, projectLabelOf, SEVERAL_PROJECTS } from './production-project';

const LABELS = new Map([[7, 'BLOSSOM'], [8, 'CEDAR']]);
const labelFor = (orderProject: number | null, itemProjects: Array<number | null>): string | null => {
  const lines = itemProjects.map((project_id) => ({ production_order_id: 'order-1', project_id }));
  return projectLabelOf(projectIdsOfOrders([{ id: 'order-1', project_id: orderProject }], lines).get('order-1') ?? [], LABELS);
};

it('names the one project its items are for', () => {
  expect(labelFor(7, [8, 8])).toBe('CEDAR');
  expect(labelFor(null, [8, null])).toBe('CEDAR');
});

it('says several when its items are for more than one', () => {
  expect(labelFor(7, [7, 8])).toBe(SEVERAL_PROJECTS);
});

it('names the order’s own project while no item names one, and nothing without any', () => {
  expect(labelFor(7, [])).toBe('BLOSSOM');
  expect(labelFor(null, [null])).toBeNull();
});
