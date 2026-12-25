import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T>(path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? 'Something went wrong. Try again.');
  return data as T;
}

/** Loads a path now and every few seconds. Answers for an older path are dropped. */
export function useLive<T>(path: string, everyMs: number) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError }>({ path });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const data = await api<T>(path);
      if (mine === latest.current) setState({ path, data });
    } catch (error) {
      // Keep showing the last good data next to the error.
      if (mine === latest.current) setState((old) => ({ path, data: old.path === path ? old.data : undefined, error: error as ApiError }));
    }
  }, [path]);
  /** Shows data that a change has just returned. */
  const set = useCallback((data: T) => { latest.current++; setState({ path, data }); }, [path]);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => { if (!document.hidden) void reload(); }, everyMs);
    return () => { latest.current++; clearInterval(timer); };
  }, [reload, everyMs]);
  return { data: state.path === path ? state.data : undefined, error: state.error, reload, set };
}

/**
 * Guests get their own id for a chat, and the customer's page hides addresses under it. In a test chat they
 * made themselves they play the customer, so this browser tab remembers the id that hides nothing.
 */
export const rememberCustomerLink = (id: string, customerId: string) => sessionStorage.setItem(`customer ${id}`, customerId);
export const customerLink = (id: string) => `/chat/${sessionStorage.getItem(`customer ${id}`) ?? id}`;
