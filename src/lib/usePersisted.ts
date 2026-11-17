import { useCallback, useEffect, useState } from "react";

const read = <T,>(storageKey: string, initial: T): T => {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw === null ? initial : (JSON.parse(raw) as T);
  } catch {
    return initial;
  }
};

/**
 * Estado de UI que sobrevive reinicios (tag elegido, orden, etc.). Nunca datos de notas.
 * Si la clave cambia (otro workspace), carga el valor guardado para esa clave.
 */
export function usePersisted<T>(key: string, initial: T) {
  const storageKey = `warnotes:${key}`;
  const [state, setState] = useState(() => ({ key: storageKey, value: read(storageKey, initial) }));

  let value = state.value;
  if (state.key !== storageKey) {
    value = read(storageKey, initial);
    setState({ key: storageKey, value });
  }

  useEffect(() => {
    try {
      localStorage.setItem(state.key, JSON.stringify(state.value));
    } catch {
      /* sin storage: el estado vive solo en memoria */
    }
  }, [state]);

  const set = useCallback(
    (next: T | ((prev: T) => T)) =>
      setState((s) => ({
        key: s.key,
        value: typeof next === "function" ? (next as (prev: T) => T)(s.value) : next,
      })),
    [],
  );
  return [value, set] as const;
}
