const namesFor = name => name.startsWith('VITE_') ? [name] : [name, `VITE_${name}`];

export function readServerEnv(name, { allowViteAlias = false } = {}) {
  const names = allowViteAlias ? namesFor(name) : [name];
  for (const candidate of names) {
    const raw = String(process.env[candidate] || '').trim();
    // Strip accidental surrounding quotes from .env / hosting dashboards
    const value = raw.replace(/^(['"])(.*)\1$/, '$2').trim();
    if (value) return value;
  }
  return '';
}

export function readServerKeys(...names) {
  return [...new Set(names.map(name => readServerEnv(name)).filter(Boolean))];
}

export function readFirstServerKey(...names) {
  return readServerKeys(...names)[0] || '';
}
