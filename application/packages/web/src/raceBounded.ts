export function raceBounded<T>(promise: Promise<T>, ms: number, onTimeout: T): Promise<{ timedOut: boolean; value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then((value) => {
      clearTimeout(timer);
      return { timedOut: false, value };
    }),
    new Promise<{ timedOut: boolean; value: T }>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true, value: onTimeout }), ms);
    }),
  ]);
}
