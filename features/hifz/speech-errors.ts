export const SPEECH_ERROR_CODES = [
  "not-allowed",
  "audio-capture",
  "silence",
  "model-unavailable",
  "worker-failed",
  "overloaded",
  "network",
] as const;

export type SpeechErrorCode = (typeof SPEECH_ERROR_CODES)[number];

export const SPEECH_ERROR_MESSAGES: Record<SpeechErrorCode, string> = {
  "not-allowed":
    "Microphone access is blocked. Allow microphone access in your browser's site settings, then try again.",
  "audio-capture":
    "No microphone could be started on this device. Check that one is connected and not in use, then try again.",
  silence:
    "No Arabic speech was detected. Check your microphone and try again.",
  "model-unavailable":
    "Local recognition isn't ready on this PC because the speech model is missing. Restore the Hifz model and try again.",
  "worker-failed":
    "Local recognition stopped unexpectedly. Your settled progress is kept; resume to try again.",
  overloaded:
    "Local recognition is falling behind on this PC. Pause for a moment, then resume.",
  network:
    "Couldn't reach local recognition. Check that the desktop app is running, then try again.",
};

export function isSpeechErrorCode(value: string): value is SpeechErrorCode {
  return (SPEECH_ERROR_CODES as readonly string[]).includes(value);
}

export function speechErrorMessage(code: SpeechErrorCode): string {
  return SPEECH_ERROR_MESSAGES[code];
}
