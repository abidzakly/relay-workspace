import { voiceDsp } from '@relay/shared';

/** The speech features live in `@relay/shared` (the browser matches the stop and resume words with them too). */
export const { SAMPLE_RATE, mfcc, rms, trimSilence, dtw, embedding, cosine } = voiceDsp;
