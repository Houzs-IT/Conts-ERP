import { type Env, fail } from '../_lib/db';

export const onRequest: PagesFunction<Env> = () => fail('NOT_FOUND', 'That address does not exist.', 404);
