import type { Env } from '../../_lib/db';
import { respondWithEngineList, PURCHASE_ORDERS_LIST } from '../../_lib/engineLists';

export const onRequestGet: PagesFunction<Env> = ({ request, env }) => respondWithEngineList(request, env, PURCHASE_ORDERS_LIST);
