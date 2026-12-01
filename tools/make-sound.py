#!/usr/bin/env python3
"""Synthesize the notification sounds for dsh-attentive.

Pure Python standard library, no dependencies: every voice below is a sine
oscillator with an explicit pitch trajectory and envelope, so the result is
reproducible on any machine and owns no third-party license.

    python3 tools/make-sound.py            # write sounds/*.wav and encode sounds/*.ogg
    python3 tools/make-sound.py --wav-only # only the WAV files (no ffmpeg needed)
    python3 tools/make-sound.py --drop-wav # remove each .wav once its .ogg exists

macOS `afplay` and Windows `System.Media.SoundPlayer` cannot decode Ogg Vorbis,
so the plugin ships a WAV sibling for every cue and the Host picks it by backend;
`--wav-only` regenerates those files without touching the OGG encodes.

Voices:
  bubble   one springy blip, pitch rising as it pops
  bounce   a ball bouncing twice, softer and higher each time  (turn completed)
  spring   rubber-band boing: an overshooting pitch with a wobble  (waiting for you)
  fail     two low notes falling, slightly detuned                  (turn failed)
  marimba  warm wooden double note with a little vibrato
"""

import argparse
import math
import random
import struct
import subprocess
import sys
import wave
from pathlib import Path

SAMPLE_RATE = 44_100
HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'sounds'


def envelope(t, attack, tau):
    """Fast linear attack into an exponential decay, normalised to 1.0."""
    if t < attack:
        return t / attack
    return math.exp(-(t - attack) / tau)


def voice(duration, pitch, amp=1.0, attack=0.003, tau=0.08, harmonics=((1.0, 1.0, 1.0),),
          noise=0.0, vibrato=None, detune=0.0):
    """Render one oscillator into a list of float samples.

    Args:
        duration: seconds of audio.
        pitch: callable(t) -> Hz, the instantaneous frequency.
        amp: peak amplitude.
        attack: seconds of linear attack.
        tau: decay time constant in seconds.
        harmonics: tuples of (frequency multiplier, amplitude, own tau).
        noise: amplitude of an attack transient (a short filtered click).
        vibrato: optional (rate Hz, depth fraction) for a wobble in the pitch.
        detune: optional fraction of the fundamental added as a second, slightly
            sharp oscillator; a few thousandths give an uneasy beating that reads
            as "something went wrong".

    Returns:
        A list of float samples.
    """
    count = int(duration * SAMPLE_RATE)
    out = [0.0] * count
    phase = [0.0] * len(harmonics)
    rng = random.Random(7)
    smooth_noise = 0.0
    beat_phase = 0.0
    for index in range(count):
        t = index / SAMPLE_RATE
        base = pitch(t)
        if vibrato is not None:
            rate, depth = vibrato
            base *= 1.0 + depth * math.sin(2.0 * math.pi * rate * t) * math.exp(-t / 0.12)
        total = 0.0
        for slot, (multiple, weight, own_tau) in enumerate(harmonics):
            phase[slot] += 2.0 * math.pi * base * multiple / SAMPLE_RATE
            total += weight * math.sin(phase[slot]) * math.exp(-t / own_tau)
        if detune > 0.0:
            beat_phase += 2.0 * math.pi * base * (1.0 + detune) / SAMPLE_RATE
            total += 0.45 * math.sin(beat_phase) * math.exp(-t / tau)
        total *= envelope(t, attack, tau)
        if noise > 0.0:
            smooth_noise = 0.65 * smooth_noise + 0.35 * (rng.random() * 2.0 - 1.0)
            total += noise * smooth_noise * math.exp(-t / 0.004)
        out[index] = amp * total
    return out


def mix_into(target, source, offset_seconds, gain=1.0):
    """Add `source` into `target` starting at an offset, growing the target if needed."""
    start = int(offset_seconds * SAMPLE_RATE)
    needed = start + len(source)
    if needed > len(target):
        target.extend([0.0] * (needed - len(target)))
    for index, value in enumerate(source):
        target[start + index] += gain * value


def echo(samples, delay=0.055, gain=0.18, repeats=2):
    """A short feedback echo; enough space to sound alive without a reverb tail."""
    out = list(samples)
    for repeat in range(1, repeats + 1):
        mix_into(out, samples, delay * repeat, gain ** repeat)
    return out


def finish(samples, rms=0.22, peak=0.98, fade=0.03, drive=1.25):
    """Fade the tail, raise to a target loudness, then soft-limit.

    A notification cue has to survive being played over a video, so the files are
    mastered loud (-12 dBFS RMS) instead of merely peak-normalised: `rms` sets the
    perceived level, `drive` compresses the peaks so the sound stays punchy
    without clipping, and `peak` is the final ceiling.
    """
    tail = min(int(fade * SAMPLE_RATE), len(samples))
    for index in range(tail):
        samples[len(samples) - tail + index] *= 1.0 - index / tail
    if not samples:
        return samples
    energy = math.sqrt(sum(value * value for value in samples) / len(samples))
    if energy > 0.0:
        samples = [value * (rms / energy) for value in samples]
    floor = math.tanh(drive)
    samples = [math.tanh(drive * value) / floor for value in samples]
    top = max((abs(value) for value in samples), default=0.0) or 1.0
    return [max(-1.0, min(1.0, value * (peak / top))) for value in samples]


def bubble():
    """One springy blip: the pitch climbs while the note pops."""
    def pitch(t):
        return 620.0 + 520.0 * (1.0 - math.exp(-t / 0.028))

    samples = voice(0.34, pitch, tau=0.085, noise=0.10,
                    harmonics=((1.0, 1.0, 0.085), (2.02, 0.20, 0.030), (3.01, 0.07, 0.015)))
    return finish(echo(samples, delay=0.052, gain=0.16))


def bounce():
    """A ball bouncing twice: each bounce is higher, softer and shorter."""
    out = [0.0] * 0
    for offset, base, gain, tau in ((0.0, 540.0, 1.0, 0.075), (0.105, 760.0, 0.62, 0.055),
                                    (0.19, 980.0, 0.34, 0.04)):
        def pitch(t, base=base):
            return base * (1.0 + 0.42 * (1.0 - math.exp(-t / 0.02)))

        samples = voice(0.22, pitch, amp=gain, tau=tau, noise=0.05,
                        harmonics=((1.0, 1.0, tau), (2.01, 0.16, tau * 0.4)))
        mix_into(out, samples, offset)
    return finish(echo(out, delay=0.06, gain=0.14))


def marimba():
    """Warm wooden double note, a fourth apart, with a light vibrato."""
    out = [0.0] * 0
    for offset, base, gain in ((0.0, 784.0, 1.0), (0.115, 1174.7, 0.78)):
        samples = voice(0.40, lambda t, base=base: base, amp=gain, attack=0.002, tau=0.10,
                        harmonics=((1.0, 1.0, 0.10), (4.0, 0.28, 0.045), (9.0, 0.06, 0.018)),
                        vibrato=(6.5, 0.0035))
        mix_into(out, samples, offset)
    return finish(echo(out, delay=0.07, gain=0.20))


def spring():
    """Rubber band: the pitch overshoots and wobbles down onto the target."""
    def pitch(t):
        return 900.0 * (1.0 + 0.55 * math.exp(-t / 0.07) * math.cos(2.0 * math.pi * 9.0 * t))

    samples = voice(0.36, pitch, tau=0.13, noise=0.06,
                    harmonics=((1.0, 1.0, 0.13), (2.0, 0.10, 0.05), (3.0, 0.04, 0.03)))
    return finish(echo(samples, delay=0.05, gain=0.15))


def fail():
    """Two low notes falling, with a little detune: unmistakably "not good"."""
    out = [0.0] * 0
    for offset, base, gain, tau in ((0.0, 700.0, 1.0, 0.10), (0.115, 520.0, 0.95, 0.16)):
        def pitch(t, base=base):
            # A short downward sag inside each note reads as deflating, not cheerful.
            return base * (1.0 - 0.03 * (1.0 - math.exp(-t / 0.04))) * (1.0 - 0.02 * t / 0.35)

        samples = voice(0.30, pitch, amp=gain, attack=0.004, tau=tau, noise=0.04, detune=0.006,
                        harmonics=((1.0, 1.0, tau), (2.0, 0.30, tau * 0.5), (3.0, 0.14, tau * 0.3),
                                   (0.5, 0.18, tau * 1.4)))
        mix_into(out, samples, offset)
    return finish(echo(out, delay=0.075, gain=0.12))


VOICES = {
    'bubble': bubble,
    'fail': fail,
    'bounce': bounce,
    'marimba': marimba,
    'spring': spring,
}


def write_wav(path, samples):
    """Write mono 16-bit PCM."""
    with wave.open(str(path), 'wb') as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for value in samples:
            frames += struct.pack('<h', int(round(value * 32767)))
        handle.writeframes(bytes(frames))


def encode_ogg(wav_path, ogg_path):
    """Encode with ffmpeg when it is available; returns True on success."""
    try:
        subprocess.run(
            ['ffmpeg', '-v', 'error', '-y', '-i', str(wav_path), '-c:a', 'libvorbis', '-q:a', '5', str(ogg_path)],
            check=True,
        )
    except (OSError, subprocess.CalledProcessError) as error:
        print(f'  ffmpeg failed for {wav_path.name}: {error}', file=sys.stderr)
        return False
    return True


def main():
    parser = argparse.ArgumentParser(description='Synthesize dsh-attentive sounds.')
    parser.add_argument('--wav-only', action='store_true', help='skip the OGG encode')
    parser.add_argument('--drop-wav', action='store_true',
                        help='remove each .wav once its .ogg is written; macOS and Windows need the .wav')
    parser.add_argument('--only', choices=sorted(VOICES), action='append', help='render only these voices')
    args = parser.parse_args()

    OUT.mkdir(exist_ok=True)
    for name in args.only or sorted(VOICES):
        samples = VOICES[name]()
        wav_path = OUT / f'{name}.wav'
        write_wav(wav_path, samples)
        peak = max(abs(value) for value in samples)
        print(f'{name:8s} {len(samples) / SAMPLE_RATE:.3f}s peak {peak:.2f} -> {wav_path.name}')
        if not args.wav_only and encode_ogg(wav_path, OUT / f'{name}.ogg') and args.drop_wav:
            wav_path.unlink()


if __name__ == '__main__':
    main()
