// Fixed timestamps keep simulation time independent of rendering and video seeks.
export async function encodeLoop(canvas, mp4, fps, count, bitrate, drawFrame) {
  if (!globalThis.VideoEncoder || !globalThis.VideoFrame) return null;
  const { width, height } = canvas;
  let config;
  for (const codec of mp4 ? ["avc1.42002a", "avc1.420034"] : ["vp09.00.10.08", "vp8"]) {
    const candidate = { codec, width, height, bitrate, framerate: fps };
    if ((await VideoEncoder.isConfigSupported(candidate)).supported) {
      config = candidate;
      break;
    }
  }
  if (!config) return null;
  const { Muxer, ArrayBufferTarget } = mp4
    ? await import("./mp4-muxer.mjs")
    : await import("./webm-muxer.mjs");
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: mp4 ? "avc" : config.codec === "vp8" ? "V_VP8" : "V_VP9", width, height, frameRate: fps },
    ...(mp4 ? { fastStart: "in-memory" } : {}),
  });
  let failure;
  const encoder = new VideoEncoder({
    output(chunk, metadata) {
      try {
        muxer.addVideoChunk(chunk, metadata);
      } catch (error) {
        failure = error;
      }
    },
    error(error) { failure = error; },
  });
  const timestamp = (i) => Math.round(i * 1e6 / fps);
  try {
    encoder.configure(config);
    for (let i = 0; i < count; i++) {
      while (!failure && encoder.encodeQueueSize > 4)
        await new Promise((resolve) => setTimeout(resolve, 5));
      if (failure) throw failure;
      await drawFrame(i);
      const frame = new VideoFrame(canvas, {
        timestamp: timestamp(i),
        duration: timestamp(i + 1) - timestamp(i),
      });
      try {
        encoder.encode(frame, { keyFrame: i % (2 * fps) === 0 });
      } finally {
        frame.close();
      }
    }
    await encoder.flush();
    if (failure) throw failure;
    muxer.finalize();
    return new Blob([target.buffer], { type: mp4 ? "video/mp4" : "video/webm" });
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}
