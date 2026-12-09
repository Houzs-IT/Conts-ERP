import type { Env } from '../../_lib/db';
import { respondWithEngineList, SALES_ORDERS_LIST } from '../../_lib/engineLists';

export const onRequestGet: PagesFunction<Env> = ({ request, env }) => respondWithEngineList(request, env, SALES_ORDERS_LIST);
