import { todayMyt } from '../vendor/scm/lib/dates';

export const PROCESSING_LEAD_DAYS = 42;

export const deriveProcessingDate = (deliveryDate: string): string => {
  const today = todayMyt();
  const d = new Date(`${deliveryDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return today;
  d.setDate(d.getDate() - PROCESSING_LEAD_DAYS);
  const lead = d.toLocaleDateString('en-CA');
  return lead < today ? today : lead;
};
