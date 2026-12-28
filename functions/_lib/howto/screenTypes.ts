import type { Company } from './types';

export type ScreenAction = {
  label: string;
  kind: 'button' | 'tab' | 'menu' | 'row-action' | 'link' | 'toggle' | 'filter';
  does: string;
  permission?: string;
  sideEffects?: string;
};

export type ScreenEntry = {
  path: string;
  title: string;
  purpose: string;
  sidebar: string;
  sections: string[];
  actions: ScreenAction[];
  detail: 'full' | 'basic';
  company: Company | 'both';
  keywords?: string[];
};
