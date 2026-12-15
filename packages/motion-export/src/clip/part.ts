/**
 * A part of a video file the person picked, read and converted so it can be stored with a film: an H.264 MP4 with AAC
 * sound, small enough for the upload limit (`videoEncodePlan` sizes it; a file still too large is made again smaller).
 * The page runs these in a worker (`./worker.ts`), so the file's demuxers stay out of the page.
 */

import { ALL_FORMATS, BlobSource, Conversion, Input, canEncodeVideo, type ConversionAudioOptions } from 'mediabunny';
import { EncoderSilent, defaultTracks, firstAudioCodec, installCodecFixes, longestShownSize, releaseToneMappers, standardRangeStep, watchForSilence } from '@openartifactsai/editor-kit/video-codecs';
import { MAX_PAGE_VIDEO_BYTES, looksLikeVideoFile, videoEncodePlan, type VideoEncodePlan } from '@openartifactsai/motion-core';
import { createMp4Output, withoutResizableArrayBuffers } from '../video/output.ts';
import { VideoPartError, type VideoFileFacts, type VideoPart } from './problem.ts';

const HEAD_BYTES = 16;

/** An encoder that took frames and gave nothing back for this long is given up on. */
const SILENT_MS = 5000;

/**
 * Reads a file's length and frame; throws a {@link VideoPartError} for one that is not a video this browser reads.
 * With `longest`, the frame is the size the clip shows longest.
 */
export async function readVideoFile(file: Blob, longest = false): Promise<VideoFileFacts> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  if (!looksLikeVideoFile(head)) throw new VideoPartError('not-video');
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (video === null) throw new VideoPartError('not-video');
    if (!(await video.canDecode())) throw new VideoPartError('unreadable');
    const duration = await input.computeDuration();
    const stats = await video.computePacketStats(60).catch(() => null);
    const audio = await input.getPrimaryAudioTrack();
    if (!(duration > 0) || !(video.displayWidth > 0 && video.displayHeight > 0)) throw new VideoPartError('unreadable');
    const size = (longest ? await longestShownSize(video, duration) : null) ?? { width: video.displayWidth, height: video.displayHeight };
    return {
      duration,
      width: size.width,
      height: size.height,
      fps: stats !== null && stats.averagePacketRate > 0 ? stats.averagePacketRate : null,
      avc: video.codec === 'avc',
      hasSound: audio !== null && (await audio.canDecode()),
    };
  } catch (error) {
    throw error instanceof VideoPartError ? error : new VideoPartError('unreadable', error);
  } finally {
    input.dispose();
  }
}

/** Whether this browser can write the picture a part is converted to (without sound it is stored silent). */
export async function canConvertVideo(plan: VideoEncodePlan): Promise<boolean> {
  try {
    return await canEncodeVideo('avc', { width: plan.width, height: plan.height, bitrate: plan.bitrate, frameRate: plan.fps });
  } catch {
    return false;
  }
}

export interface VideoPartOptions {
  /** The part, in the file's seconds. */
  start: number;
  end: number;
  facts: VideoFileFacts;
  /** 0–1 through the conversion; a smaller try starts again from 0. */
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

/** What one conversion carries across its tries. */
interface Tries {
  /** H.264 is written on the Baseline profile (after an encoder went silent on a higher one). */
  baseline: boolean;
  /** The last try wrote the sound again, so its failure may have been the sound's. */
  writingSound: boolean;
}

/** How the sound goes into the part: written again (AAC, or Opus where AAC fails), copied when it is AAC already, or left out. */
async function partSound(input: Input, plan: VideoEncodePlan): Promise<ConversionAudioOptions | null> {
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    if (typeof AudioEncoder !== 'undefined' && (await track.canDecode())) {
      const numberOfChannels = Math.max(1, Math.min(2, track.numberOfChannels));
      const codec = await firstAudioCodec(['aac', 'opus'], { numberOfChannels, sampleRate: 48_000, bitrate: plan.audioBitrate }, 'settle');
      if (codec) return { codec, numberOfChannels, sampleRate: 48_000, bitrate: plan.audioBitrate, forceTranscode: true };
    }
    return track.codec === 'aac' ? {} : null;
  } catch {
    return null;
  }
}

async function convertOnce(file: Blob, options: VideoPartOptions, plan: VideoEncodePlan, report: (progress: number) => void, withSound: boolean, tries: Tries): Promise<VideoPart> {
  const encoders = installCodecFixes();
  encoders.reset(tries.baseline);
  const { silent, stop } = watchForSilence(encoders, SILENT_MS);
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const mp4 = createMp4Output();
  let conversion: Conversion | undefined;
  try {
    const sound = withSound && options.facts.hasSound ? await partSound(input, plan) : null;
    tries.writingSound = sound?.codec !== undefined;
    const video = await input.getPrimaryVideoTrack();
    const matrix = video ? (await video.getColorSpace().catch(() => null))?.matrix : null;
    encoders.writeColours(matrix === undefined || matrix === null || matrix === 'bt709');
    const toStandard = video ? await standardRangeStep(video, file, plan.width, plan.height) : null;
    const sameSize = video !== null && video.displayWidth === plan.width && video.displayHeight === plan.height;
    defaultTracks(mp4.output);
    const made = await withoutResizableArrayBuffers(() =>
      Conversion.init({
        input,
        output: mp4.output,
        tracks: 'primary',
        trim: { start: options.start, end: options.end },
        video: {
          codec: 'avc',
          width: plan.width,
          height: plan.height,
          fit: 'contain',
          bitrate: plan.bitrate,
          frameRate: plan.fps,
          forceTranscode: true,
          ...(tries.baseline && sameSize ? { crop: { left: 0, top: 0, width: plan.width, height: plan.height } } : {}),
          ...(toStandard ? { process: toStandard } : {}),
        },
        audio: sound ?? { discard: true },
        showWarnings: false,
      }),
    );
    conversion = made;
    if (!made.isValid || !made.utilizedTracks.some((track) => track.isVideoTrack())) throw new VideoPartError('no-encoder');
    made.onProgress = (progress) => report(progress);
    const abort = (): void => void made.cancel();
    options.signal?.addEventListener('abort', abort, { once: true });
    try {
      await Promise.race([made.execute(), silent]);
    } finally {
      options.signal?.removeEventListener('abort', abort);
    }
    options.signal?.throwIfAborted();
    const bytes = mp4.file();
    if (bytes === null) throw new VideoPartError('failed');
    return { bytes, width: plan.width, height: plan.height, sound: sound !== null && made.utilizedTracks.some((track) => track.isAudioTrack()) };
  } catch (error) {
    encoders.closeAll();
    void conversion?.cancel().catch(() => undefined);
    throw error;
  } finally {
    stop();
    input.dispose();
  }
}

/** One try at a size: again on Baseline when the encoder went silent, again without the sound when the sound failed. */
async function convertTry(file: Blob, options: VideoPartOptions, plan: VideoEncodePlan, tries: Tries): Promise<VideoPart> {
  const report = (progress: number): void => options.onProgress?.(progress);
  const onProfile = async (withSound: boolean): Promise<VideoPart> => {
    try {
      return await convertOnce(file, options, plan, report, withSound, tries);
    } catch (error) {
      if (tries.baseline || !(error instanceof EncoderSilent)) throw error;
      tries.baseline = true;
      return convertOnce(file, options, plan, report, withSound, tries);
    }
  };
  try {
    return await onProfile(true);
  } catch (error) {
    if (!tries.writingSound || error instanceof EncoderSilent) throw error;
    options.signal?.throwIfAborted();
    return onProfile(false);
  } finally {
    releaseToneMappers();
  }
}

/**
 * Converts the part `start`–`end` of `file`: smaller at each try while the result is over the upload limit. Throws a
 * {@link VideoPartError}, or the abort reason once `signal` aborts.
 */
export async function convertVideoPart(file: Blob, options: VideoPartOptions): Promise<VideoPart> {
  const seconds = options.end - options.start;
  const tries: Tries = { baseline: false, writingSound: false };
  for (let attempt = 0; ; attempt++) {
    const plan = videoEncodePlan(options.facts, seconds, attempt);
    if (plan === null) throw new VideoPartError('too-large');
    if (attempt === 0 && !(await canConvertVideo(plan))) throw new VideoPartError('no-encoder');
    let part: VideoPart;
    try {
      part = await convertTry(file, options, plan, tries);
    } catch (error) {
      options.signal?.throwIfAborted();
      throw error instanceof VideoPartError ? error : new VideoPartError('failed', error);
    }
    if (part.bytes.byteLength <= MAX_PAGE_VIDEO_BYTES) {
      options.onProgress?.(1);
      return part;
    }
  }
}
