import { can, type Level } from './access';

type Asker = { levels?: Record<string, Level> };

export const maySeeCleanerPay = (session: Asker): boolean => can(session, 'cleaningPay', 'view');
export const maySeeCleaningBilling = (session: Asker): boolean => can(session, 'cleaningBilling', 'view');
export const mayBillCleaning = (session: Asker): boolean => can(session, 'cleaningBilling', 'edit');
export const maySetCleaningPrices = (session: Asker): boolean => can(session, 'cleaningPrices', 'edit');
export const maySetServicePrices = (session: Asker): boolean => maySetCleaningPrices(session) || can(session, 'maintenance', 'full');
