import { useCallback, useLayoutEffect, useRef } from 'react';

type Delivery<T> = {
  noteId: string;
  receive?: (picture: T) => void;
  pending: Map<string, symbol>;
  ready: Map<string, T>;
};

/** The pane and its full-screen window share a flush ref. A late upload
 * belongs to that owner and note, never to a previous editor's snapshot. */
export function pictureDelivery<T>() {
  const owners = new WeakMap<object, Delivery<T>>();
  return function usePictureDelivery(panel: object | undefined, noteId: string, receive: (picture: T) => void) {
    const local = useRef(null);
    const owner = panel ?? local;
    useLayoutEffect(() => {
      let route = owners.get(owner);
      if (!route || route.noteId !== noteId) {
        route = { noteId, pending: new Map(), ready: new Map() };
        owners.set(owner, route);
      }
      route.receive = receive;
      for (const value of route.ready.values()) receive(value);
      route.ready.clear();
      return () => {
        if (route.receive === receive) delete route.receive;
      };
    }, [owner, noteId, receive]);

    return useCallback((id: string) => {
      const route = owners.get(owner);
      if (!route || route.noteId !== noteId) return;
      const revision = Symbol();
      route.pending.set(id, revision);
      route.ready.delete(id);
      return (value?: T) => {
        if (owners.get(owner) !== route || route.pending.get(id) !== revision) return;
        route.pending.delete(id);
        if (value === undefined) return;
        if (route.receive) route.receive(value);
        else route.ready.set(id, value);
      };
    }, [owner, noteId]);
  };
}
