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

if __name__ == "__main__":
    raw = sys.stdin.buffer.read()
    matches = scan(raw)
    samples = np.frombuffer(raw, '<f').reshape(-1, 2)

    def waveform(center):
        # Keep both channels on the same amplitude scale across both boundaries.
        radius = R * 60 // 1000  # 50 ms of travel plus 10 ms of visible audio.
        return np.rint(samples[center-radius:center+radius+1].T * 32768).astype(int).tolist()

    print(json.dumps([
        dict(start=start/R, end=(start+d)/R, similarity=score, matched=(j-i)/10,
             startWave=waveform(start), endWave=waveform(start+d))
        for d, start, i, j, score in sorted(matches, key=lambda row: -row[-1])
    ], allow_nan=False))
