import { type Env, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { todayMyt } from '../../_lib/ops';
import { showcaseUnits, todayBlock, fiveStarReviews, insights, liveFigures, addDays } from '../../_lib/showcase';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;

  const units = await showcaseUnits(env);
  const today = todayMyt();
  const [day, reviews, ins] = await Promise.all([
    todayBlock(env, units), fiveStarReviews(env, units, 14), insights(env, units, addDays(today, -30), addDays(today, -1)),
  ]);
  return json({
    generatedAt: new Date().toISOString(), today: day, listings: units, reviews,
    live: liveFigures(day, units, ins), overrides: {},
  });
};
