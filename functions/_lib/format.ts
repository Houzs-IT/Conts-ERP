import { fmtDate, fmtDayMonth, fmtSen } from '../../engine/frontend/src/vendor/shared/format';

export const numericDate = (d: string) => fmtDate(d);

export const numericDay = (d: string) => fmtDayMonth(d);

export const rmText = (sen: number) => fmtSen(Math.round(Number(sen)) || 0);
