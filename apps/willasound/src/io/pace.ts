/** Called now and then by long tasks, with how much is done from 0 to 1. Await it. */
export type Tick = (done: number) => Promise<void> | undefined;

/** Lets waiting clicks and drawing go first. Unlike a timer, this is not slowed down in the background. */
const rest = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });

/** A tick that pauses often enough to keep the window responsive. */
export const pacer = (onProgress?: (done: number) => void): Tick => {
  let last = performance.now();
  return (done) => {
    if (performance.now() - last < 10) return undefined;
    onProgress?.(done);
    return rest().then(() => {
      last = performance.now();
    });
  };
};
