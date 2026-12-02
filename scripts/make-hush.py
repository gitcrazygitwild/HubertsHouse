#!/usr/bin/env python3
"""Makes "Hush", Hubert's House's sleep sound, for functions/sleep-stream.js.

Run once (needs numpy and ffmpeg); the output is committed:
    python3 scripts/make-hush.py

What it is and why:
- Steady noise, deeper than white noise: flat to 100 Hz, then falling 4.5 dB per octave
  (between pink and brown), with the hiss above ~4.5 kHz rolled off and the sub-bass
  below ~35 Hz removed (speakers waste power there). Low, "rumbly" noise like a fan or
  the womb, not a high hiss. No heartbeat, music, waves or swells: nothing that changes.
- A 5-minute cycle made in the frequency domain, so its end runs into its start with no
  seam; nobody can pick out a 5-minute repeat in noise.
- A 30-second fade-in played once at the start, so it never starts suddenly.
- AAC-LC, 32 kHz mono, cut into 15-second pieces for HLS (Sonos recommends 10-15 s).

Output: functions/sounds/hush.aac (ADTS frames: the intro, then the cycle) and
functions/sounds/hush.json (sample rate, frames per piece, byte offset of each piece).
"""
import json, os, subprocess, sys, tempfile
import numpy as np

SR, FRAME, SEG_FRAMES, CYCLE_SEGS, INTRO_SEGS = 32000, 1024, 469, 20, 2
SEG = SEG_FRAMES * FRAME                      # samples per piece (15.008 s)
N = CYCLE_SEGS * SEG                          # the cycle (5 min 0.16 s)
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'functions', 'sounds')

def cycle(seed=20261202):
    rng = np.random.default_rng(seed)
    f = np.fft.rfftfreq(N, 1 / SR); f[0] = 1
    shape = np.minimum(1, (f / 100) ** -0.75)                  # flat to 100 Hz, then -4.5 dB/oct
    shape /= np.sqrt(1 + (35 / f) ** 4)                         # 2nd-order high-pass at 35 Hz
    shape /= np.sqrt(1 + (f / 4500) ** 4)                       # 2nd-order low-pass at 4.5 kHz
    spectrum = (rng.standard_normal(f.size) + 1j * rng.standard_normal(f.size)) * shape
    spectrum[0] = 0
    x = np.fft.irfft(spectrum, N)                              # periodic: x[N-1] runs into x[0]
    return x / np.sqrt(np.mean(x ** 2)) * 10 ** (-18 / 20)     # -18 dBFS RMS

def main():
    x = cycle()
    peak = np.max(np.abs(x)); assert peak < 0.95, peak
    ramp = (np.arange(INTRO_SEGS * SEG) / (INTRO_SEGS * SEG)) ** 2   # gentle fade-in, 0 → 1
    intro = x[-INTRO_SEGS * SEG:] * ramp                             # the cycle's end, so it runs into its start
    pcm = np.concatenate([intro, x, x[:SEG]])                        # the tail lets the last piece encode fully
    with tempfile.TemporaryDirectory() as tmp:
        wav, aac = os.path.join(tmp, 'in.f32'), os.path.join(tmp, 'out.aac')
        pcm.astype('<f4').tofile(wav)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', wav,
                        '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '64k', '-f', 'adts', aac], check=True)
        data = open(aac, 'rb').read()
    frames, i = [], 0                                                # ADTS frame boundaries
    while i < len(data):
        assert data[i] == 0xFF and data[i + 1] & 0xF0 == 0xF0, 'not ADTS'
        length = ((data[i + 3] & 3) << 11) | (data[i + 4] << 3) | (data[i + 5] >> 5)
        frames.append(i); i += length
    frames.append(len(data))
    # Frame 0 is the encoder's priming frame: ADTS frame j carries input frame j - 1.
    pieces = INTRO_SEGS + CYCLE_SEGS
    need = 1 + pieces * SEG_FRAMES
    assert len(frames) - 1 >= need, (len(frames), need)
    starts = [frames[1 + k * SEG_FRAMES] for k in range(pieces + 1)]
    body = data[starts[0]:starts[-1]]
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'hush.aac'), 'wb').write(body)
    meta = { 'name':'Hush', 'sampleRate':SR, 'frameSamples':FRAME, 'pieceFrames':SEG_FRAMES, 'intro':INTRO_SEGS, 'cycle':CYCLE_SEGS,
             'offsets':[s - starts[0] for s in starts] }
    open(os.path.join(OUT, 'hush.json'), 'w').write(json.dumps(meta) + '\n')
    print(f'Hush: {pieces} pieces of {SEG / SR:.3f} s, {len(body) / 1e6:.2f} MB, peak {20 * np.log10(peak):.1f} dBFS')

if __name__ == '__main__':
    sys.exit(main())
