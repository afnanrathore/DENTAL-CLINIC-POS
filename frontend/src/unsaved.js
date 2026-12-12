const flags = new Map();
const listeners = new Set();

function emit() {
  const dirty = flags.size > 0;
  listeners.forEach((listener) => listener(dirty));
}

export function setUnsaved(key, dirty) {
  if (dirty) flags.set(key, true);
  else flags.delete(key);
  emit();
}

export function hasUnsaved() {
  return flags.size > 0;
}

export function subscribeUnsaved(listener) {
  listeners.add(listener);
  listener(flags.size > 0);
  return () => listeners.delete(listener);
}
