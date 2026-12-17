import { z } from "zod";

const HINLIM_API_BASE = "https://pim.hinlim.com:11115/api/v1";
const MAX_IDS_PER_DETAIL_CALL = 100;
const HINLIM_TIMEOUT_MS = 20_000;

export type HinlimLogin = { user: string; password: string };

export type HinlimStockRow = {
  hinlimId: string;
  name: string;
  description: string | null;
  style: string | null;
  group: string | null;
  subgroup: string | null;
  category: string | null;
  colour: string | null;
  size: string | null;
  material: string | null;
  qty: number | null;
  poQty: number | null;
  poEta: string | null;
  rrpRm: number | null;
  lastModified: string | null;
};

export class HinlimApiError extends Error {}

const optionalText = z.string().nullish();
const optionalNumber = z.number().nullish();

const hinlimProductSchema = z.object({
  Id: z.union([z.string(), z.number()]).transform(String),
  Name: z.string(),
  Description: optionalText,
  Style: optionalText,
  Group: optionalText,
  Subgroup: optionalText,
  Category: optionalText,
  Color: z.array(z.string()).nullish(),
  Size: optionalText,
  Material: optionalText,
  Qty: optionalNumber,
  POQty: optionalNumber,
  POETA: optionalText,
  RRPRM: optionalNumber,
  mod: optionalText,
});

const hinlimEnvelopeSchema = z.object({ result: z.literal(true), products: z.array(z.unknown()).optional(), token: z.string().optional() });

export function toHinlimStockRow(rawProduct: unknown): HinlimStockRow | null {
  const parsed = hinlimProductSchema.safeParse(rawProduct);
  if (!parsed.success) return null;
  const product = parsed.data;
  return {
    hinlimId: product.Id,
    name: product.Name,
    description: product.Description ?? null,
    style: product.Style ?? null,
    group: product.Group ?? null,
    subgroup: product.Subgroup ?? null,
    category: product.Category ?? null,
    colour: product.Color && product.Color.length > 0 ? product.Color.join(", ") : null,
    size: product.Size ?? null,
    material: product.Material ?? null,
    qty: product.Qty ?? null,
    poQty: product.POQty ?? null,
    poEta: product.POETA ? product.POETA.slice(0, 10) : null,
    rrpRm: product.RRPRM ?? null,
    lastModified: product.mod ? product.mod.slice(0, 10) : null,
  };
}

async function postHinlim(path: string, body: unknown, token?: string): Promise<z.infer<typeof hinlimEnvelopeSchema>> {
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${HINLIM_API_BASE}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(HINLIM_TIMEOUT_MS),
  });
  if (!response.ok) throw new HinlimApiError(`Hinlim ${path} returned HTTP ${response.status}`);
  const envelope = hinlimEnvelopeSchema.safeParse(await response.json());
  if (!envelope.success) throw new HinlimApiError(`Hinlim ${path} returned an unexpected body`);
  return envelope.data;
}

export async function fetchHinlimStock(login: HinlimLogin, hinlimIds: string[]): Promise<HinlimStockRow[]> {
  if (hinlimIds.length === 0) return [];
  const { token } = await postHinlim("/login", { apiClientId: login.user, password: login.password });
  if (!token) throw new HinlimApiError("Hinlim /login returned no token");
  const idBatches: string[][] = [];
  for (let offset = 0; offset < hinlimIds.length; offset += MAX_IDS_PER_DETAIL_CALL) {
    idBatches.push(hinlimIds.slice(offset, offset + MAX_IDS_PER_DETAIL_CALL));
  }
  const batchResponses = await Promise.all(idBatches.map((idBatch) => postHinlim("/product", { id: idBatch }, token)));
  return batchResponses
    .flatMap((batchResponse) => batchResponse.products ?? [])
    .map(toHinlimStockRow)
    .filter((row): row is HinlimStockRow => row !== null);
}
