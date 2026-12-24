import { type Env, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { ownerFor } from '../../_lib/ownerScope';
import { ownerReviews } from '../../_lib/ownerReviews';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const url = new URL(request.url);
  const owner = await ownerFor(env, session, url);
  if (owner instanceof Response) return owner;
  return json(await ownerReviews(env, owner.id, {
    unitId: url.searchParams.get('unitId'), page: Number(url.searchParams.get('page')) || 1, pageSize: Number(url.searchParams.get('pageSize')) || 20,
  }));
};
