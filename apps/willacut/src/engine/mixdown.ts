import { toSeconds } from "../core/time";
import type { Sequence } from "../core/types";
import { isAudible, Mix, partsOf, readerFor, Voice } from "./audio";
import { effectsTail } from "./audio-effects";
import type { PcmReader, Stereo } from "./pcm";

export const MIX_RATE = 48000;
/** Pieces are at least this long, in seconds. */
const PIECE = 20;
/** Samples over which one piece hands over to the next. */
const JOIN = 960;
/** Samples of silence before the sound, where effects that see ahead have room. */
const LEAD = 2400;
const BLOCK = 10 * MIX_RATE;

export const heardParts = (seq: Sequence, from: number, to: number) =>
  seq.audio
    .filter((t) => isAudible(seq, t))
    .flatMap(partsOf)
    .filter((p) => p.to > from && p.from < to);

/**
 * Mixes the frames `from` up to `to` in pieces, so that a long sequence does not fill the memory.
 * Every piece begins early enough for reverbs, echoes and compressors to be in the state they would
 * have reached by then, and fades over from the end of the piece before it.
 */
export async function* mixdown(
  seq: Sequence,
  from: number,
  to: number,
  piece = PIECE,
): AsyncGenerator<Stereo, void, unknown> {
  const all = heardParts(seq, 0, Number.POSITIVE_INFINITY);
  const tail = Math.max(0, ...all.map((p) => effectsTail(p.clip.effects)));
  const total = Math.round(toSeconds(seq.rate, to - from) * MIX_RATE);
  const size = Math.round(Math.max(piece, Math.min(60, 2 * tail)) * MIX_RATE);
  const earliest = -Math.round(toSeconds(seq.rate, from) * MIX_RATE);
  const readers = new Map<string, PcmReader | null>();
  let before: Stereo | null = null;
  try {
    for (let start = 0; start < total; start += size) {
      const end = Math.min(total, start + size);
      const early = Math.max(earliest, start - Math.ceil(tail * MIX_RATE));
      const length = LEAD + end - early + JOIN;
      const ctx = new OfflineAudioContext(2, length, MIX_RATE);
      const mix = new Mix(ctx, seq, from);
      mix.startAt = (LEAD - early) / MIX_RATE;
      mix.output.connect(ctx.destination);
      for (const part of all) {
        const first = mix.sampleOf(part.from);
        if (mix.sampleOf(part.to) <= early || first >= end + JOIN) {
          if (first < start) {
            readers.get(part.clip.id)?.close();
            readers.delete(part.clip.id);
          }
          continue;
        }
        let reader = readers.get(part.clip.id);
        if (reader === undefined) {
          reader = await readerFor(part.clip, (tail + 0.5) * part.clip.speed + 0.5);
          readers.set(part.clip.id, reader);
        }
        if (!reader) continue;
        const voice = new Voice(mix, part, reader, early);
        const until = Math.min(voice.end, end + JOIN);
        while (voice.filled < until) (await voice.read(Math.min(BLOCK, until - voice.filled)))();
      }
      const rendered = await ctx.startRendering();
      const skip = LEAD + start - early;
      const out = [0, 1].map((c) => {
        const data = rendered.getChannelData(c);
        const now = data.slice(skip, skip + end - start);
        const old = before?.[c];
        for (let i = 0; old && i < Math.min(JOIN, now.length); i++)
          now[i] = old[i] + ((now[i] - old[i]) * i) / JOIN;
        return now;
      }) as Stereo;
      before = [0, 1].map((c) =>
        rendered.getChannelData(c).slice(skip + end - start, skip + end - start + JOIN),
      ) as Stereo;
      yield out;
    }
  } finally {
    for (const reader of readers.values()) reader?.close();
  }
}
