import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const toPascal = (kebab) => kebab.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join('');

function walk(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|mjs|js)$/.test(n) ? [p] : [];
  });
}

export function usedIconNames(srcDir, lucideNames) {
  const known = new Set(lucideNames);
  const used = new Set();
  for (const f of walk(srcDir)) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/['"`]([A-Za-z][A-Za-z0-9-]*)['"`]/g)) {
      const s = m[1];
      if (known.has(s)) used.add(s);
      if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)) { const p = toPascal(s); if (known.has(p)) used.add(p); }
    }
  }
  return [...used].sort();
}

export function usedIconsPlugin(srcDir) {
  const ID = 'virtual:used-icons', RESOLVED = '\0' + ID;
  return {
    name: 'used-icons',
    resolveId: id => (id === ID ? RESOLVED : null),
    async load(id) {
      if (id !== RESOLVED) return null;
      const lucide = await import('lucide-react');
      const names = usedIconNames(srcDir, Object.keys(lucide).filter(k => /^[A-Z]/.test(k) && !k.endsWith('Icon') && k !== 'Icon' && !k.startsWith('Lucide')));
      return `import { ${names.join(', ')} } from 'lucide-react';\nexport default { ${names.join(', ')} };\n`;
    },
  };
}
