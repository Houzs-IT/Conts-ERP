// @ts-ignore — qrcode-generator ships its own .d.ts but the typings
// don't always resolve cleanly under Workers' resolver. Library is
// pure JS and stable.
import qrcode from "qrcode-generator";
import type { Env } from "../types";
import { issueStaffToken } from "./caseTracking";

export function qrSvg(text: string, cellSizePx = 4): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = count * cellSizePx;

  const cells: string[] = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        cells.push(
          `<rect x="${c * cellSizePx}" y="${r * cellSizePx}" width="${cellSizePx}" height="${cellSizePx}"/>`
        );
      }
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`,
    `<rect width="${size}" height="${size}" fill="#fff"/>`,
    `<g fill="#000">${cells.join("")}</g>`,
    `</svg>`,
  ].join("");
}

export async function getOrIssueCustomerPortalToken(
  env: Env,
  assrId: number,
): Promise<string> {
  return issueStaffToken(env, assrId);
}

export function customerPortalUrlFor(env: Env, token: string): string {
  const origin = (env as any).PUBLIC_APP_URL || "https://erp.houzscentury.com";
  return `${String(origin).replace(/\/$/, "")}/portal/case/${token}`;
}
