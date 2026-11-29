// tests/fixtures/cartLocks.ts

// jsdom does not implement Web Locks. Model exclusive callback ordering while
// retaining the real cart state, completion receipts and localStorage.
export function installCartLocks(): () => void {
  const previous = Object.getOwnPropertyDescriptor(window.navigator, "locks");
  const queues = new Map<string, Promise<unknown>>();
  Object.defineProperty(window.navigator, "locks", {
    configurable: true,
    value: {
      request: (name: string, callback: () => unknown) => {
        const result = (queues.get(name) ?? Promise.resolve()).then(callback);
        queues.set(
          name,
          result.catch(() => undefined)
        );
        return result;
      }
    }
  });
  return () => {
    if (previous) Object.defineProperty(window.navigator, "locks", previous);
    else Reflect.deleteProperty(window.navigator, "locks");
  };
}
