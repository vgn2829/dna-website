import { generatePaletteRequest, type PaletteRequest, type PaletteSnapshot } from './generation';

let lastSnapshot: PaletteSnapshot | undefined;

self.onmessage = ({ data }: MessageEvent<PaletteRequest>) => {
  const result = generatePaletteRequest(data, lastSnapshot);
  lastSnapshot = 'snapshot' in result ? result.snapshot : undefined;
  self.postMessage(result);
};
