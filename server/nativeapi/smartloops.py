import numpy as np, json, sys
R = 24000

def scan(raw):
    x = np.frombuffer(raw, '<f').reshape(-1, 2)
    n = len(x) // 1200
    if n < 300 or n > 14400:
        return []

    out = []
    for period in spectral_periods(x, n):
        check_period(x, period, out)
    if not out:
        for period in waveform_periods(x, n):
            check_period(x, period, out, tolerant=True)
    return out


def spectral_periods(x, n):
    # Rank repeat periods using normalized 50 ms spectra.
    y = x[:n * 1200:3].mean(1).reshape(n, 400)
    z = np.abs(np.fft.rfft(y, axis=1)[:, 1:193]).reshape(n, 32, 6).sum(2)
    z = np.log(z + 0.01)
    z -= z.mean(0)
    z /= np.linalg.norm(z, axis=1, keepdims=True) + 0.01
    ac = np.fft.irfft((abs(np.fft.rfft(z, 2 * n, axis=0)) ** 2).sum(1))[:n] / (n - np.arange(n)) ** 0.6
    ac[:max(160, n // 7)] = 0
    ac[n - max(120, n // 9):] = 0
    for _ in range(10):
        k = ac.argmax()
        if not k:
            break
        ac[k - 4:k + 5] = 0
        s = (z[:-k] * z[k:]).sum(1)
        m = np.convolve(s, np.ones(100) / 100, 'valid')
        if m.max() < 0.68:
            continue
        t = int(m.argmax() + 50) * 1200

        # Refine the period within 100 ms using mono waveform correlation.
        a = x[t - R:t + R].mean(1)
        b = x[t + k * 1200 - R - 2400:t + k * 1200 + R + 2400].mean(1)
        corr = np.fft.irfft(np.fft.rfft(b, 65536) * np.fft.rfft(a, 65536).conj())[:4801]
        yield int(k * 1200 + corr.argmax() - 2400)


def waveform_periods(x, n):
    # Rank sample-aligned repeats independently of the 50 ms spectral frames.
    step = 8
    mono = x.mean(axis=1)
    reduced = mono[:len(mono)//step*step].reshape(-1, step).mean(axis=1)
    size = 1 << (2 * len(reduced) - 1).bit_length()
    power = abs(np.fft.rfft(reduced, size)) ** 2
    ac = np.fft.irfft(power)[:len(reduced)]
    minimum = max(160, n // 7) * 1200
    maximum = (n - max(120, n // 9)) * 1200
    ac[:minimum//step] = 0
    ac[maximum//step:] = 0
    for _ in range(4):
        peak = int(ac.argmax())
        if ac[peak] <= 0:
            break
        ac[peak-R//step:peak+R//step] = 0
        coarse = peak * step
        # Refine on a bounded sample of the overlap, including the quieter sections.
        length = len(mono) - coarse - step
        stride = max(1, length // 100000)
        ref = mono[:length:stride]
        yield max(range(max(minimum, coarse-step), coarse+step+1),
                  key=lambda d: np.dot(ref, mono[d:d+length:stride]))


def check_period(x, d, out, tolerant=False):
    # Require a sustained stereo match and avoid silence.
    h = 2400
    l = (len(x) - d) // h * h

    def energy(v):
        return np.einsum('ij,ij->i', v.reshape(-1, h * 2), v.reshape(-1, h * 2))
    e = energy(x[:l]) + energy(x[d:d + l])
    q = 1 - energy(x[:l] - x[d:d + l]) / (e + 1e-10)
    ok = (q > 0.68) & (e > e.max() * 0.001)
    if tolerant:
        # A changed instrument can interrupt a repeat for several 100 ms blocks.
        active = e > e.max() * 0.001
        smoothed = np.convolve(np.where(active, q, 0), np.ones(15) / 15, 'same')
        ok = smoothed > 0.60
    runs = np.flatnonzero(np.diff(np.r_[False, ok, False])).reshape(-1, 2)
    if not len(runs):
        return
    i, j = max(runs, key=lambda r: r[1] - r[0])
    if j - i < max(55, d / R * 2):
        return
    if tolerant and (q[i:j].mean() < 0.75 or q[i+3:min(j-3, i+25)].max() < 0.9):
        return
    if any((abs(d - r[0]) < R or (d > r[0] and abs(d / r[0] - round(d / r[0])) < 0.001) for r in out)):
        return

    # Find a low-error millisecond inside the matching run.
    u = int(i + 3 + np.argmax(q[i + 3:min(j - 3, i + 25)])) * h
    v = x[u:u + h] - x[u + d:u + d + h]
    err = np.convolve((v * v).sum(1), np.ones(24), 'valid')
    start = int(u + err.argmin() + 12)
    out.append([d, start, int(i), int(j), round(float(q[i:j].mean()), 5)])


def music_features(samples):
    # 20 ms frames, with bounded FFT batches even for long recordings.
    mono = samples[:len(samples)//4*4].reshape(-1, 8).mean(axis=1)
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(mono, 512), 1024)[::120]
    frequencies = np.arange(12, 350) * (R/4) / 1024
    pitch = np.rint(12*np.log2(frequencies/440)).astype(int) % 12
    bins = np.eye(12)[pitch]
    chroma = np.empty((len(frames), 12))
    onset = np.empty(len(frames))
    previous = np.zeros((1, len(pitch)))
    window = np.hanning(1024)
    for i in range(0, len(frames), 512):
        magnitude = abs(np.fft.rfft(frames[i:i+512]*window, axis=1)[:, 12:350])
        chroma[i:i+512] = (magnitude**1.5) @ bins
        spectrum = np.sqrt(magnitude)
        flux = np.diff(spectrum, axis=0, prepend=previous)
        onset[i:i+512] = np.maximum(0, flux).sum(axis=1)
        previous = spectrum[-1:]
    chroma /= np.linalg.norm(chroma, axis=1, keepdims=True) + 1e-8
    return chroma, onset


def pulse_frames(onset):
    # Fit several successive beats to reduce tempo errors from frame rounding.
    signal = onset - onset.mean()
    size = 1 << (2*len(signal)-1).bit_length()
    ac = np.fft.irfft(abs(np.fft.rfft(signal, size))**2)[:301]
    ac /= ac[0] + 1e-12
    periods = np.arange(17, 50, 0.025)
    strength = np.mean([np.interp(periods*k, np.arange(len(ac)), ac)
                        for k in range(1, 7)], axis=0)
    best = strength.argmax()
    return float(periods[best]) if strength[best] >= 0.13 else None


def projected_cadence(chroma, peaks, anchors, prominence, beat):
    # No return was recorded. Project the next beat only if the closing
    # attacks support that grid and resolve back to the opening pitch class.
    last = peaks[-1]
    end = last + round(beat)
    if end >= len(chroma)-2 or end < 0.8*len(chroma):
        return None
    recent = np.array(peaks[-24:])
    aligned = sum(np.min(abs(recent - (last - k*beat))) <= beat*0.12
                  for k in range(1, 8))
    if aligned < 5:
        return None
    width = round(beat*0.6)
    closing = chroma[last+3:last+3+width].mean(axis=0)
    best = None
    for start in anchors:
        count = (end-start)/beat
        beats = round(count)
        if (start > len(chroma)*0.4 or end-start < 400 or abs(count-beats) > 0.15
                or (beats % 4 and beats % 3)):
            continue
        opening = chroma[start+3:start+3+width].mean(axis=0)
        harmony = np.dot(opening, closing)
        if harmony < 0.72 or opening.argmax() != closing.argmax():
            continue
        score = harmony + min(3, prominence[start])*0.1 + (end-start)/len(chroma)
        if best is None or score > best[0]:
            best = (score, start, end, beats)
    return best


def refine_join(samples, start, end, travel, tolerance, *, fixed_end=False):
    # For musical joins move both cuts together to preserve the beat interval.
    # Quiet joins can search the whole end window independently.
    half = 48 if fixed_end else 24
    margin = tolerance if fixed_end else tolerance + travel
    region = samples[end-margin-half:end+margin+half]
    windows = np.lib.stride_tricks.sliding_window_view(region, 2*half, axis=0)
    best = (float("inf"), 0, 0)
    for shift in range(0, 2*travel+1, 12):
        point = start-travel+shift
        index = 0 if fixed_end else shift
        choices = windows[index:index+2*tolerance+1]
        error = ((choices - samples[point-half:point+half].T)**2).mean(axis=(1, 2))
        error += 4*((choices[:, :, half-1]-samples[point])**2).sum(axis=1)
        k = int(error.argmin())
        best = min(best, (error[k], int(point), int(end-margin+index+k)))
    return best[1], best[2]


def long_return(chroma, onset, peaks, beat):
    # Search all attacks, including ordinary beats outside the top anchors.
    # Try the longest eight-beat multiples first and check both sides of the cut.
    half = round(4*beat)
    attacks = np.array(peaks)
    minimum = max(400, len(onset)*0.6)
    for beats in range(int(len(onset)/(8*beat))*8, 0, -8):
        delay = beats*beat
        if delay < minimum:
            break
        targets = attacks + delay
        indices = np.searchsorted(attacks, targets - beat*0.1)
        ends = attacks[indices.clip(max=len(attacks)-1)]
        valid = (attacks >= half) & (ends+half <= len(onset)) & (abs(ends-targets) <= beat*0.1)
        best = None
        for start, end in zip(attacks[valid], ends[valid]):
            a, b = slice(start-half, start+half), slice(end-half, end+half)
            harmony = (chroma[a]*chroma[b]).sum(axis=1).reshape(2, half).mean(axis=1)
            if harmony.min() < 0.73 or harmony.mean() < 0.75:
                continue
            rhythm = np.dot(onset[a], onset[b]) / (np.linalg.norm(onset[a])*np.linalg.norm(onset[b])+1e-9)
            score = harmony.mean() + 0.5*rhythm
            if rhythm >= 0.9 and (best is None or score > best[0]):
                best = (score, int(start), int(end), beats)
        if best is not None:
            return best


def musical_joins(samples):
    if not 15 * R <= len(samples) <= 720 * R:
        return
    chroma, onset = music_features(samples)
    beat = pulse_frames(onset)
    if beat is None or np.median(chroma.max(axis=1)) < 0.48:
        return

    # Favor entrances after a drop in activity over ordinary beats.
    threshold = np.percentile(onset, 85)
    peaks = [i for i in range(26, len(onset)-10)
             if onset[i] > threshold and onset[i] == onset[i-7:i+8].max()]
    if not peaks:
        return
    prominence = {i: onset[i] / (threshold + onset[i-25:i-4].mean()) for i in peaks}
    anchors = sorted(peaks, key=prominence.get, reverse=True)[:80]
    # Compare deviations from the track's usual pitch content and attack
    # level. A common backing or steady activity can otherwise dominate both
    # cosine scores even when the melodies differ.
    pitches = chroma
    chroma = chroma - chroma.mean(axis=0)
    chroma /= np.linalg.norm(chroma, axis=1, keepdims=True) + 1e-8
    onset = onset - onset.mean()
    phrase = None
    best = None
    for start in anchors:
        for end in anchors:
            # For short loops or late returns require a full eight beats
            # of supporting evidence instead of just the first three attacks.
            local = start > len(onset)*0.55 or end-start < len(onset)*0.3
            span = round((8 if local else 3)*beat)
            if end-start < max(400, len(onset)/7) or end+span >= len(onset):
                continue
            count = (end-start)/beat
            beats = round(count)
            if abs(count-beats) > 0.18 or (beats % 4 and beats % 3):
                continue
            # Matching chords and attacks after the cut can mark a return even
            # when the instruments, timing or recording differ between phrases.
            a, b = slice(start, start+span), slice(end, end+span)
            harmony = (chroma[a]*chroma[b]).sum(axis=1).mean()
            rhythm = np.dot(onset[a], onset[b]) / (np.linalg.norm(onset[a])*np.linalg.norm(onset[b])+1e-9)
            if local:
                if beats % 8 or harmony < 0.82 or rhythm < 0.85:
                    continue
                score = harmony + 0.5*rhythm - abs(count-beats)
                if phrase is None or score > phrase[0]:
                    phrase = (score, start, end, beats)
                continue
            if harmony < 0.73 or rhythm < 0.65:
                continue
            score = (harmony + 0.5*rhythm + 0.15*min(6, prominence[start], prominence[end])
                     + 0.25*(end-start)/len(onset) - abs(count-beats))
            if best is None or score > best[0]:
                best = (score, start, end, beats)

    extended = long_return(chroma, onset, peaks, beat)
    if extended is not None:
        yield musical_cut(samples, extended, beat, False)
        if best is not None and best[3] == extended[3]:
            best = None
    if phrase is not None:
        yield musical_cut(samples, phrase, beat, False)
    projected = best is None and phrase is None and extended is None
    if projected:
        best = projected_cadence(pitches, peaks, anchors, prominence, beat)
    if best is not None:
        yield musical_cut(samples, best, beat, projected)


def musical_cut(samples, match, beat, projected):
    _, start, end, beats = match
    # Cut just ahead of the attack, preserving the beat interval to within 5 ms.
    frame = R//50
    left, right = refine_join(samples, (start-3)*frame, (end-3)*frame, frame, R//200)
    return dict(kind="musical", start=left/R, end=right/R, projected=projected,
                bpm=round(3000/beat, 1), beats=beats)


def quiet_joins(samples):
    # These are audition points between phrases, not evidence of a repeat.
    if not 15 * R <= len(samples) <= 720 * R:
        return
    frame = R // 100
    blocks = samples[:len(samples)//frame*frame].reshape(-1, frame*2)
    power = np.einsum('ij,ij->i', blocks, blocks) / blocks.shape[1]
    reference = np.percentile(power, 90)
    if reference < 1e-8:
        return
    quiet = power < reference * 0.01
    gaps = np.flatnonzero(np.diff(np.r_[False, quiet, False])).reshape(-1, 2)
    breaks = []
    for i, j in gaps:
        if i < 200 or j-i < 60 or power[i-200:i].max() < reference * 0.1:
            continue
        if j == len(power):
            # Cut during the decay, before any trailing digital silence.
            breaks.append((i+20)*frame)
        elif power[j:j+50].mean() > reference * 0.1:
            breaks.append((j-12)*frame)
    if len(breaks) < 2:
        return

    # Preserve the intro once, then offer the longest regions first.
    start = breaks[0]
    for end in reversed(breaks[-3:]):
        if end-start >= 8*R:
            yield refine_join(samples, start, end, frame, R//20, fixed_end=True)


def suggestions(raw):
    matches = scan(raw)
    samples = np.frombuffer(raw, '<f').reshape(-1, 2)

    def waveform(center):
        # Keep both channels on the same amplitude scale across both boundaries.
        radius = R * 60 // 1000  # 50 ms of travel plus 10 ms of visible audio.
        return np.rint(samples[center-radius:center+radius+1].T * 32768).astype(int).tolist()

    if not matches:
        inferred = []
        for musical in musical_joins(samples):
            inferred.append(dict(**musical, startWave=waveform(round(musical["start"]*R)),
                                 endWave=waveform(round(musical["end"]*R))))
        return inferred + [
            dict(kind="quiet", start=start/R, end=end/R,
                 startWave=waveform(start), endWave=waveform(end))
            for start, end in quiet_joins(samples)
        ]
    return [
        dict(start=start/R, end=(start+d)/R, similarity=score, matched=(j-i)/10,
             startWave=waveform(start), endWave=waveform(start+d))
        for d, start, i, j, score in sorted(matches, key=lambda row: -row[-1])
    ]


if __name__ == "__main__":
    print(json.dumps(suggestions(sys.stdin.buffer.read()), allow_nan=False))
