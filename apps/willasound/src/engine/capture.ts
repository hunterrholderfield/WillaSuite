/** Hands the sound of an input to the page, in the browser's audio thread. */
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare const registerProcessor: (name: string, type: new () => AudioWorkletProcessor) => void;

const SIZE = 2048;

registerProcessor(
  "willasound-capture",
  class extends AudioWorkletProcessor {
    private channels: Float32Array[] = [];
    private filled = 0;
    private open = true;
    constructor() {
      super();
      this.port.onmessage = () => {
        this.send();
        this.open = false;
        this.port.postMessage(null);
      };
    }
    private send() {
      if (this.filled) this.port.postMessage(this.channels.map((c) => c.slice(0, this.filled)));
      this.filled = 0;
    }
    process([input]: Float32Array[][]) {
      if (!this.open || !input.length) return this.open;
      const n = input[0].length;
      if (input.length !== this.channels.length || this.filled + n > SIZE) {
        this.send();
        if (input.length !== this.channels.length)
          this.channels = input.map(() => new Float32Array(SIZE));
      }
      input.forEach((c, i) => {
        this.channels[i].set(c, this.filled);
      });
      this.filled += n;
      return true;
    }
  },
);
