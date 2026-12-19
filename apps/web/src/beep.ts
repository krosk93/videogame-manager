let audioContext: AudioContext | null = null;

export function initBeep(): void {
  try {
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    audioContext ??= new AudioCtor();
    void audioContext.resume();
  } catch {
    // Audio feedback is optional.
  }
}

export function playBeep(kind: "success" | "error"): void {
  const ctx = audioContext;
  if (!ctx) return;
  try {
    void ctx.resume();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const duration = kind === "success" ? 0.12 : 0.28;
    oscillator.type = kind === "success" ? "sine" : "square";
    oscillator.frequency.setValueAtTime(kind === "success" ? 1320 : 260, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(kind === "success" ? 0.07 : 0.05, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  } catch {
    // Ignore audio errors.
  }
}
