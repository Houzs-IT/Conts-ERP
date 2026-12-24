export type Company = 'conts' | 'dream_crafter';

export type HowToField = {
  label: string;
  required: boolean;
  value: string;
  example?: string;
};

export type HowToStep = {
  do: string;
  page?: string;
  highlight?: string;
  fields?: HowToField[];
  check?: string;
  then?: string;
};

export type HowToMistake = { mistake: string; fix: string };

export type HowToPermission = string;

export type HowToGuide = {
  id: string;
  title: string;
  keywords: string[];
  module: string;
  purpose: string;
  prerequisites: string[];
  who: string;
  permission: HowToPermission[];
  permissionAny?: HowToPermission[];
  page: string;
  sidebar: string;
  steps: HowToStep[];
  checkBefore: string[];
  result: string;
  warnings: string[];
  undo: string;
  approvals?: string;
  deadlines?: string;
  commonMistakes: HowToMistake[];
  workedExample: string;
  related: string[];
  nextStep?: string;
  contact: string;
  companies: Company[];
  variants?: HowToVariant[];
};

export type HowToVariant = {
  case: string;
  companies?: Company[];
  differences: string[];
};

export type HowToFlowStep = {
  guide: string;
  role: string;
  handoff: string;
};

export type HowToFlow = {
  id: string;
  title: string;
  keywords: string[];
  summary: string;
  companies: Company[];
  steps: HowToFlowStep[];
};

export type HowToModule = {
  id: string;
  section: string;
  company: Company | 'both';
  oneLine: string;
  purpose: string;
  usedBy: string;
  pages: { name: string; path: string; area?: string }[];
  links: string[];
  guides: string[];
};

export type HowToTerm = {
  term: string;
  aliases: string[];
  keywords: string[];
  definition: string;
  company: Company | 'both';
  labels: string[];
  page?: string;
  guides?: string[];
};

export type HowToError = {
  id: string;
  module: string;
  match: string;
  meaning: string;
  cause: string;
  fix: string;
  keywords?: string[];
};
