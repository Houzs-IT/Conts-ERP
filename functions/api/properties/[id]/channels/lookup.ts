import { type Env } from '../../../../_lib/db';
import { hotelRooms, buildingFor } from '../../../../_lib/channexChannels';

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const gate = await buildingFor(request, env, String(params.id));
  if ('response' in gate) return gate.response;
  return hotelRooms(env, await request.json<any>().catch(() => null));
};
