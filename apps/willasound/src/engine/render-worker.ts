import { type RenderJob, runJob } from "./render-job";

export type FromRender = { progress: number } | { channels: Float32Array[] } | { error: string };

// The page's types describe a window, which takes other arguments here.
const post = self.postMessage.bind(self) as (m: FromRender, transfer?: Transferable[]) => void;

self.onmessage = (e: MessageEvent<RenderJob>) => {
  try {
    const job = runJob(e.data);
    for (let said = 0; ; ) {
      const step = job.next();
      if (step.done) {
        post(
          { channels: step.value },
          step.value.map((c) => c.buffer),
        );
        return;
      }
      if (step.value - said < 0.01) continue;
      said = step.value;
      post({ progress: said });
    }
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) });
  }
};
