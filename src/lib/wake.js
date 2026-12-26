// Some DACs and wireless speakers sleep between sounds and cut off the start of
// the next one. This holds the audio output open so that they are awake in time.

let context;

export function openOutput() {
  if (context) return;
  context = new AudioContext();
  // Noise around -90 dB: inaudible, but unlike pure silence it isn't treated as
  // "nothing playing" by browsers and devices that check for that.
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) / 32768;
  const source = new AudioBufferSourceNode(context, { buffer, loop: true });
  source.connect(context.destination);
  source.start();
}

export function closeOutput() {
  context?.close();
  context = undefined;
}

// Resolves once the output has been open for the given time, or never if it is
// closed first. Timed by the audio clock: background pages' timers are throttled.
export function outputAwake(seconds) {
  if (context.currentTime >= seconds) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = new ConstantSourceNode(context, { offset: 0 });
    timer.onended = resolve;
    timer.connect(context.destination);
    timer.start();
    timer.stop(seconds);
  });
}
