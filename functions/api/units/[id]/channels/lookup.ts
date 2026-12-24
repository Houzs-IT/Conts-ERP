import { type Env } from '../../../../_lib/db';
import { linkedUnitFor, hotelRooms } from '../../../../_lib/channexChannels';

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const gate = await linkedUnitFor(request, env, String(params.id));
  if ('response' in gate) return gate.response;
  return hotelRooms(env, await request.json<any>().catch(() => null));
};
