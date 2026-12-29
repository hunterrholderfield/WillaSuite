/** The audio thread's side of the player. */
import { Deck, type ToDeck } from "./deck";

// TypeScript has no types for this scope.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare const registerProcessor: (name: string, type: new () => AudioWorkletProcessor) => void;
declare const sampleRate: number;
declare const currentFrame: number;

registerProcessor(
  "willasound-player",
  class extends AudioWorkletProcessor {
    private readonly deck = new Deck(sampleRate, (m, transfer) =>
      this.port.postMessage(m, transfer ?? []),
    );
    constructor() {
      super();
      this.port.onmessage = (e: MessageEvent<ToDeck>) => this.deck.receive(e.data);
    }
    process(_: Float32Array[][], outputs: Float32Array[][]) {
      const [left, right] = outputs[0];
      this.deck.process(left, right, currentFrame);
      return true;
    }
  },
);
