import { useSyncExternalStore } from "react";

// A value others read: replaced with set(), never changed in place; each replacement tells the
// subscribers.
type Store<T> = {
  get: () => T;
  set: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
};

export const createStore = <T>(initial: T): Store<T> => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

// A store's value in a component, re-rendered when it's replaced.
export const useStore = <T>(store: Store<T>) => useSyncExternalStore(store.subscribe, store.get);
