import type { Env } from '../../_lib/db';
import { respondWithEngineList, SALES_INVOICES_LIST } from '../../_lib/engineLists';

export const onRequestGet: PagesFunction<Env> = ({ request, env }) => respondWithEngineList(request, env, SALES_INVOICES_LIST);
