import { can, type Level } from './access';

type Asker = { levels?: Record<string, Level> };

export const maySeeCleanerPay = (session: Asker): boolean => can(session, 'cleaningPay', 'view');
/** Cleaner pay is also the internal cost of a cleaning item in Service prices: without the grant it is not sent, and
 *  what is stored stays as it is whatever a save carries. */
export const isPayHidden = (session: Asker, domain: string): boolean => domain === 'cleaning' && !maySeeCleanerPay(session);
export const maySeeCleaningBilling = (session: Asker): boolean => can(session, 'cleaningBilling', 'view');
export const mayBillCleaning = (session: Asker): boolean => can(session, 'cleaningBilling', 'edit');
export const maySetCleaningPrices = (session: Asker): boolean => can(session, 'cleaningPrices', 'edit');
export const maySetServicePrices = (session: Asker): boolean => maySetCleaningPrices(session) || can(session, 'maintenance', 'full');
