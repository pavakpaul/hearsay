// English voices supported by kokoro-js, best rated first within each group.
export const KOKORO_VOICES = {
  'American, female': ['af_heart', 'af_bella', 'af_nicole', 'af_aoede', 'af_kore', 'af_sarah', 'af_alloy', 'af_nova', 'af_sky', 'af_jessica', 'af_river'],
  'American, male': ['am_fenrir', 'am_michael', 'am_puck', 'am_echo', 'am_eric', 'am_liam', 'am_onyx', 'am_santa', 'am_adam'],
  'British, female': ['bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily'],
  'British, male': ['bm_fable', 'bm_george', 'bm_lewis', 'bm_daniel'],
};

export const voiceName = (id) => id[3].toUpperCase() + id.slice(4);
