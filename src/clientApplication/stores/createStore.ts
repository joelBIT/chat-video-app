/**
 * A minimal external store. The state is immutable: an update returns a new state object (and new objects for everything that changed),
 * never a changed copy of the old one. Subscribers are told only when the state really changed (a different object), and React reads it
 * with useSyncExternalStore (see hooks/useChat.ts), so a component re-renders when the part of the state it selected changes.
 */
export interface Store<S> {
    getState: () => S;
    setState: (update: (state: S) => S) => void;
    subscribe: (listener: () => void) => () => void;
}

export function createStore<S>(initialState: S): Store<S> {
    let state: S = initialState;
    const listeners = new Set<() => void>();

    return {
        getState: (): S => state,

        setState: (update: (state: S) => S): void => {
            const next: S = update(state);
            if (next === state) {
                return;                 // Nothing changed: nobody needs to render
            }

            state = next;
            listeners.forEach((listener: () => void) => listener());
        },

        subscribe: (listener: () => void): (() => void) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        }
    };
}
