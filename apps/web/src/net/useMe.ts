import { useEffect, useState } from 'react';
import { api, type Me } from './api.ts';

let asked: Promise<Me | null> | null = null;

/**
 * Who is asking, asked once per page. `device` is set on a phone (or another browser) signed in
 * with its own key: there, the switches that keep a lost phone safe are shown but locked.
 */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    asked ??= api.me().catch(() => {
      asked = null;
      return null;
    });
    let live = true;
    void asked.then((m) => {
      if (live) setMe(m);
    });
    return () => {
      live = false;
    };
  }, []);
  return me;
}
