import { dateInputValue } from './format';

/** The Malaysia day a request was sent, as YYYY-MM-DD. The time is stored in UTC. */
export const sentDay = (sentAt: string): string => dateInputValue(sentAt);
