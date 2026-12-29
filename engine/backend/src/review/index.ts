// Conts only: the entry of the store review copy's Worker (wrangler.review.toml). The same engine behind the checks in
// handler.ts. No scheduled job and no queue consumer: the copy runs only when somebody asks it something.
import "./install-guard";
import engine from "../index";
import { reviewHandler } from "./handler";

export default { fetch: reviewHandler(engine) };
