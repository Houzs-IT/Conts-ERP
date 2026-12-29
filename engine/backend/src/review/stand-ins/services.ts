// Conts only: the store review copy's answers for mail, maps, the Hinlim stock list and the app's own two callbacks.

const json = (body: unknown, status = 200) => Response.json(body, { status });

const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** Accepted, then delivered. Nothing is sent. */
export async function mailAnswer(request: Request, url: URL): Promise<Response> {
  if (request.method === "POST" && url.pathname === "/emails") return json({ id: `demo-${crypto.randomUUID()}` });
  const id = url.pathname.split("/")[2] ?? "";
  return json({ message_id: `<${id}@review.invalid>`, last_event: "delivered" });
}

type Point = { lat: number; lng: number };

/** A made-up point in the Klang Valley, always the same for the same text. */
function pointFor(text: string): Point {
  let h = 2166136261;
  for (const ch of text.trim().toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return { lat: 3.0 + (h % 2000) / 10_000, lng: 101.55 + (Math.floor(h / 2000) % 2000) / 10_000 };
}

/** Road distance and time between two made-up points: the straight line and a little more, at town speed. */
function leg(a: Point, b: Point): { status: "OK"; distance: { value: number }; duration: { value: number } } {
  const metres = Math.round(Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111_000 * 1.3);
  return { status: "OK", distance: { value: metres }, duration: { value: Math.round(metres / 8) } };
}

const coordinates = (list: string): Point[] =>
  list.split("|").filter(Boolean).map((pair) => {
    const [lat, lng] = pair.split(",").map(Number);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat: lat!, lng: lng! } : pointFor(pair);
  });

export async function mapsAnswer(_request: Request, url: URL): Promise<Response> {
  const q = url.searchParams;
  if (url.pathname.endsWith("/geocode/json")) {
    const address = q.get("address") ?? "";
    return json({
      status: "OK",
      results: [{
        formatted_address: address,
        geometry: { location: pointFor(address), location_type: "APPROXIMATE" },
        address_components: [{ long_name: "Selangor", types: ["administrative_area_level_1"] }],
      }],
    });
  }
  if (url.pathname.endsWith("/distancematrix/json")) {
    const from = coordinates(q.get("origins") ?? "");
    const to = coordinates(q.get("destinations") ?? "");
    return json({ status: "OK", rows: from.map((a) => ({ elements: to.map((b) => leg(a, b)) })) });
  }
  if (url.pathname.endsWith("/directions/json")) {
    const stops = (q.get("waypoints") ?? "").split("|").filter((s) => s && s !== "optimize:true");
    const path = [q.get("origin") ?? "", ...stops, q.get("destination") ?? ""].map(pointFor);
    return json({
      status: "OK",
      routes: [{ waypoint_order: stops.map((_, i) => i), legs: path.slice(1).map((b, i) => leg(path[i]!, b)) }],
    });
  }
  return json({ status: "REQUEST_DENIED" });
}

/** The stock list of an invented supplier: one line for each item asked about. */
export async function hinlimAnswer(request: Request, url: URL): Promise<Response> {
  if (url.pathname.endsWith("/login")) return json({ result: true, token: "demo" });
  const { id } = await readJson(request);
  const products = (Array.isArray(id) ? id : []).map((value, i) => ({
    Id: String(value),
    Name: `Demo item ${String(value)}`,
    Description: "Demo answer: an invented stock line",
    Qty: 10 + (i % 5),
    POQty: 0,
    RRPRM: 100,
  }));
  return json({ result: true, products });
}

const COLUMNS = ["ps", "lt", "lm", "r2r"];
const FIGURES = ["income", "cleaning", "utilities", "additional", "misc", "ownerBase", "topUp", "rentBack", "late"];

/** The two things the engine asks the app: the rental split of the profit report (nothing rented) and a content report
 *  (taken, and passed to nobody). */
export async function appAnswer(request: Request, url: URL): Promise<Response> {
  if (url.pathname === "/api/supply-chain/content-report") return json({ ok: true });
  if (url.pathname !== "/api/supply-chain/pnl-rental-split") return json({ error: { message: "Not in the demo copy." } }, 404);
  const body = await readJson(request);
  const zero = () => Object.fromEntries(FIGURES.map((f) => [f, 0]));
  const month = body.unitsOnly === true
    ? { units: {} }
    : { units: {}, columns: Object.fromEntries(COLUMNS.map((c) => [c, zero()])), leftOut: { own: 0, none: 0 }, additional: {}, o2: [] };
  return json({ months: Object.fromEntries((Array.isArray(body.months) ? body.months : []).map((m) => [String(m), month])) });
}
