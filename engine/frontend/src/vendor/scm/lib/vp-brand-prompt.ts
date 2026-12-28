import type { ChoiceOpts } from '../components/ChoiceDialog';
import { authedFetch } from './authed-fetch';
import { serviceNotify } from './dialog-service';

export type VpBrandAsk = { suggested: string | null; options: string[] };

type ChooseFn = (opts: ChoiceOpts) => Promise<string | null>;

let liveChoose: ChooseFn | null = null;

export function registerVpBrandPrompt(choose: ChooseFn | null): void {
  liveChoose = choose;
}

export function vpBrandChoice(docNo: string, ask: VpBrandAsk): ChoiceOpts {
  const suggested = ask.suggested != null && ask.options.includes(ask.suggested) ? ask.suggested : null;
  const ordered = suggested ? [suggested, ...ask.options.filter((o) => o !== suggested)] : ask.options;
  return {
    title: `Which brand is ${docNo} for?`,
    body:
      'Nothing on this bill names a brand. Pick the brand of the fair it was sold at, '
      + 'for the Venture Portal commission. The order itself does not change.',
    options: ordered.map((o) => (o === suggested
      ? { value: o, label: o, detail: 'The brand of the fair this bill is linked to' }
      : { value: o, label: o })),
    cancelLabel: 'Skip',
  };
}

export async function askVpBrand(docNo: string, ask: VpBrandAsk | null): Promise<void> {
  if (ask == null || ask.options.length === 0) return;
  const choose = liveChoose;
  if (choose == null) return;
  const brand = await choose(vpBrandChoice(docNo, ask));
  if (brand == null) return;
  try {
    await authedFetch(`/mfg-sales-orders/${encodeURIComponent(docNo)}/vp-brand`, {
      method: 'PUT',
      body: JSON.stringify({ brand }),
    });
  } catch (e) {
    await serviceNotify({
      title: 'Brand not saved',
      body: `${docNo} is saved, but its brand for the Venture Portal is not: ${
        e instanceof Error ? e.message : 'something went wrong'}. Pick it again, or Skip.`,
      tone: 'error',
    });
    await askVpBrand(docNo, { ...ask, suggested: brand });
  }
}
