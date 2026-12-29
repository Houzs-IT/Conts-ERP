// Draws the real meeting room and booking link screens with what the review copy answers (scripts/api-checks/
// store-review.mjs): a record in the wrong shape throws here as it would on the reviewer's screen.
import { createRequire } from 'node:module';

const root = new URL('../..', import.meta.url).pathname;
const require = createRequire(import.meta.url);

export async function meetingScreens() {
  const { build } = await import('esbuild'); // the one vite ships
  const { outputFiles: [bundle] } = await build({
    stdin: { contents: `export { RoomsPage, LinksPage, RoomDialog, roomForm } from './src/pages/meetings/MeetingsAdmin.tsx';
      export { GuestBookingForm } from './src/pages/meetings/GuestBookingForm.tsx';
      export { inUsualHours } from './src/lib/meetings.ts';`, resolveDir: root, loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent',
    plugins: [{ name: 'no-icons', setup(b) {
      // The icon list is made by vite's build; these screens are drawn without icons.
      b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: 'none' }));
      b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'export default {}; export const icons = {};', loader: 'js' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', bundle.text)(require, module, module.exports);
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const screens = module.exports;
  return { ...screens, draw: (name, props) => renderToStaticMarkup(createElement(screens[name], props)) };
}
