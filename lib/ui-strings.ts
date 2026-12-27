// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Chrome
  skipToContent: "Skip to content",
  menu: "Menu",
  recordNow: "Record now",
  footerNoteTagline: "Free webcam and microphone recording that never leaves your device.",
  moreOptions: "More options",

  // Recorder tool
  recorderLabel: "Webcam recorder",
  camera: "Camera",
  cameraDefault: "Default camera",
  cameraFirst: "First available camera",
  microphone: "Audio input",
  micDefault: "Default microphone",
  micNone: "No microphone",
  resolution: "Resolution",
  res720: "1280 x 720",
  res1080: "1920 x 1080",
  mirrorPreview: "Mirror preview",
  mirrored: "Mirrored",
  straight: "Straight",
  micToggle: "Microphone",
  micOn: "On",
  micOff: "Off",
  startPreview: "Start camera preview",
  stopPreview: "Stop preview",
  waiting: "Opening camera…",
  askMic: "Opening microphone…",
  testSummary: "Microphone off · Microphone test running time {time} s · Input level peaked at {peak}%",
  testNoMeter: "Microphone off · Microphone test running time {time} s · Input level unavailable",
  restartPreview: "Restart preview",
  record: "Record",
  beforeRecording: "Recording starts after a 3-second countdown. You can cancel before it starts.",
  recorderPolicy: "Camera access is disabled on this page. Your camera has not started.",
  recorderUnavailable: "Camera capture is unavailable in this browser.",
  recorderFailed: "Recording could not be saved. Please restart the camera and try again.",
  wtMissing: "No camera found. Connect a camera and try again.",
  wtOpening: "Waiting for the camera…",
  wtFrame: "Capture a still frame to check the picture.",
  pause: "Pause",
  resume: "Resume",
  stop: "Stop",
  cancelCountdown: "Cancel",
  download: "Download video",
  retake: "Retake",
  replay: "Replay",
  livePreview: "Live preview",
  noPreviewYet: "The viewfinder wakes up when you start the camera.",
  countdownLabel: "Recording in {n}",
  recordingLabel: "Recording",
  recordingPaused: "Paused",
  recordingDone: "Recording complete",
  previewNote: "Live preview · {mirror} · {w} x {h}",
  demoNoCamera: "No camera or microphone",
  micFirst: "First available microphone",
  sampleTimer: "Recording sample {s} of {total} s",
  meterMissing: "Level meter unavailable. You can still record a sample.",
  sampleFailed: "The sample could not be saved. Try again.",
  sampleStopped: "Microphone off",
  newTest: "New test",
  tryDemo: "Try a silent demo",
  exitDemo: "Exit demo",
  demoTitle: "DEMO",
  demoStatus: "Silent demo · Camera and microphone off",
  recordDemo: "Record demo",
  demoDone: "Silent demo recorded",
  downloadDemo: "Download demo",
  demoNote: "Demo stream · no camera · {w} x {h}",
  micOffNote: "Microphone off",
  takeLength: "{s} s · {ext}",
  notReadyHint: "Start the camera preview first.",
  allowCameraHint: "Your browser will ask to allow the camera.",
  errCameraDenied: "Camera access was denied. Allow the camera for this site in your browser's address bar, then try again.",
  errNoCamera: "No camera found. Check that one is connected, then try again — or run the Webcam Test to see what your browser detects.",
  errNoSupport: "This browser cannot open a camera. Try Chrome, Edge or another Chromium browser.",
  errCameraBusy: "Camera is in use. Close other apps or tabs using it, then try again.",
  tryAgain: "Try again",
  openWebcamTest: "Webcam Test",
  waitFor: "Allow the camera to begin",

  // Webcam test tool
  wtLabel: "Webcam test",
  wtStart: "Start camera test",
  wtStop: "Stop test",
  captureFrame: "Capture a frame",
  frameCaptured: "Frame captured · {w} x {h} PNG",
  cameraReleased: "Camera released",
  wtStatus: "Live preview · {mirror} · {w} x {h}",

  // Microphone test tool
  mtLabel: "Microphone test",
  mtStart: "Start microphone test",
  mtStop: "Stop test",
  inputLevel: "Input level",
  recordSample: "Record a {s}-second sample",
  sampleReady: "Sample recorded · {s} s · Microphone off",
  savedView: "Live preview was {mirror}",
  savedAudio: "Microphone on",
  wtPrivacy: "Your camera stops when you leave this page.",
  recordingSample: "Recording sample {s} of {total} s · Input level {level}%",
  sampleRecorded: "Sample recorded",
  play: "Play",
  mtStatusRunning: "Microphone test running — speak and watch the meter move. Input level is live.",
  mtStatusIdle: "Press start and allow the microphone to see your input level. Input level will show here.",
  errMicDenied: "Microphone access was denied. Allow the microphone for this site in your browser's address bar, then try again.",
  errNoMic: "No microphone found. Connect a microphone and retry the Microphone Test.",
  errMicBusy: "The microphone is busy in another app or tab. Close it, then try again.",
  openMicTest: "Microphone Test",
  sampleLength: "{s} s sample",

  // Trim & overlay export tool
  teLabel: "Trim and overlay export",
  teTitle: "Finish a take: trim it and add your brand",
  teLead: "Pick a video you recorded, set the part to keep, add an optional text or image brand overlay, and export a new local file.",
  videoFile: "Video file",
  chooseVideo: "Choose a video",
  chooseImage: "Choose an image",
  startSec: "Start (s)",
  endSec: "End (s)",
  brandText: "Brand text",
  brandImage: "Brand image (PNG or JPG)",
  exportBtn: "Export trimmed video",
  exporting: "Exporting…",
  exported: "Exported",
  exportedDetail: "Exported — {s} s {ext} · saved on your device",
  downloadClip: "Download",
  errNeedVideo: "Choose a video file first.",
  errBadRange: "The end time must be after the start time.",
  errNoVideoCodec: "This browser cannot encode video. Try Chrome, Edge or another Chromium browser.",
  errExportFailed: "The export failed. Your file and settings are unchanged — check the times and try again.",
  decodeFallback: "Your browser could not decode this file's video, so the export below is a slate placeholder, not your footage. For a real export, use an MP4 or WebM your browser can play.",
  fileReady: "{name} · {size}",

  // Contact form
  contactName: "Your name",
  contactEmail: "Email",
  contactMessage: "Message",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent: "Message sent — we usually reply within two business days.",
  contactError: "The message could not be sent. Check your connection and try again.",
  contactStatus: "Status",

  // Webcam test extras
  wtStatusIdle: "Press start and allow the camera to see your live picture.",
  wtAllow: "Allow the camera to begin",

  // Microphone test extras
  micRunning: "Microphone test running · Input level {level}%",
  micIdle: "Idle · Input level {level}% · the test runs in your browser.",
  micPlaying: "Playing your sample · Input level {level}%",
  micPaused: "Paused · Input level {level}% · the test runs in your browser.",
  meterLabel: "Input level meter",
  micPrivacyNote: "The test runs in your browser. Nothing you say or record is uploaded.",
  errMicUnsupported: "This browser cannot open a microphone. Try Chrome, Edge or another Chromium browser.",

  // Trim & overlay export extras
  startSeconds: "Start (s)",
  endSeconds: "End (s)",
  teDropHint: "Drag a video here, or choose one from your device",
  teChooseVideo: "Choose a video",
  teFileLoaded: "{name} · {s} s loaded",
  tePrivacyNote: "Trimming and branding run on your device. Your video never leaves your browser.",
  brandTextLabel: "Brand text",
  brandTextPlaceholder: "e.g. ACME Films",
  brandImageAdd: "Add brand image",
  brandImageChange: "Change image",
  brandImageNone: "No brand image",
  teExport: "Export trimmed video",
  teExporting: "Exporting…",
  teExportNeeds: "Choose a video to export",
  exportedLabel: "Exported",
  downloadExport: "Download video",
  startAnother: "Start another",
  errDecode: "This browser could not decode that file's video. Try an MP4 or WebM recorded here.",
  errEncode: "The export failed. Your file and settings are unchanged — check the times and try again.",
  errRange: "The end time must be after the start time.",
  errVideoToolarge: "That file is larger than 500 MB. Trim a shorter file.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
