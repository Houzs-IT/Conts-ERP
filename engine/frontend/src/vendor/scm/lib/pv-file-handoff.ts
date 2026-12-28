import type { PvFilePayload } from './payment-voucher-queries';

let stash: PvFilePayload[] = [];

export const stashPvFiles = (files: PvFilePayload[]): void => { stash = files; };

export const takePvFiles = (): PvFilePayload[] => {
  const taken = stash;
  stash = [];
  return taken;
};

export const pvFileToFile = (f: PvFilePayload): File => {
  const bin = atob(f.dataBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], f.name, { type: f.mime });
};
