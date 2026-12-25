import unittest

import numpy as np

from smartloops import R, scan, suggestions


class LoopDetection(unittest.TestCase):
    def test_partial_repeat_with_intermittent_changes(self):
        rng = np.random.default_rng(42)
        audio = rng.normal(0, 0.1, (50 * R, 2)).astype('<f')
        delay = 27 * R + 19826
        for second in range(8, 20):
            start = second * R
            length = int(0.85 * R)
            audio[start+delay:start+delay+length] = audio[start:start+length]
        matches = scan(audio.tobytes())
        self.assertTrue(matches)
        period, start, _, _, score = matches[0]
        self.assertEqual(period, delay)
        self.assertTrue(8 * R <= start < 20 * R)
        self.assertGreater(score, 0.75)

    def test_single_pass_with_intro_and_no_return(self):
        # Distinct pitched attacks at a half-second pulse. Only the last
        # pitch class resolves to the first, with no second opening phrase.
        audio = np.zeros((21*R, 2), dtype='<f')
        time = np.arange(R//2)/R
        rng = np.random.default_rng(42)
        for i in range(32):
            note = 0 if i == 0 else 12 if i == 31 else rng.integers(1, 12)
            tone = np.sin(2*np.pi*220*2**(note/12)*time)
            at = 4*R+i*R//2
            audio[at:at+R//2] = (tone*np.exp(-10*time))[:, None]
        results = suggestions(audio.tobytes())
        self.assertTrue(results)
        row = results[0]
        self.assertEqual(row['kind'], 'musical')
        self.assertTrue(row['projected'])
        self.assertEqual(row['beats'], 32)
        self.assertAlmostEqual(row['bpm'], 120, delta=1)
        self.assertAlmostEqual(row['start'], 4, delta=0.15)
        self.assertAlmostEqual(row['end'], 20, delta=0.15)

    def test_short_phrase_return_without_sustained_waveform_repeat(self):
        audio = np.zeros((25*R, 2), dtype='<f')
        time = np.arange(R//2)/R
        rng = np.random.default_rng(16)
        notes = rng.integers(1, 12, 40)
        notes[0:3] = notes[32:35] = [0, 5, 9]
        for i, note in enumerate(notes):
            # Vary phase between attacks and leave a break before the return.
            if i in (30, 31):
                continue
            wave = np.sin(2*np.pi*220*2**(note/12)*time + rng.uniform(0, 6))
            at = 3*R+i*R//2
            audio[at:at+R//2] = (wave*np.exp(-10*time))[:, None]
        row = suggestions(audio.tobytes())[0]
        self.assertEqual(row['kind'], 'musical')
        self.assertFalse(row['projected'])
        self.assertAlmostEqual(row['start'], 3, delta=0.15)
        self.assertAlmostEqual(row['end']-row['start'], 16, delta=0.05)
        self.assertNotIn('similarity', row)

    def test_late_phrase_return_in_long_track(self):
        audio = np.zeros((60*R, 2), dtype='<f')
        time = np.arange(R//2)/R
        rng = np.random.default_rng(42)
        notes = rng.integers(0, 12, 118)
        notes[96:108] = notes[72:84]
        for i, note in enumerate(notes):
            wave = np.sin(2*np.pi*220*2**(note/12)*time + rng.uniform(0, 6))
            at = R+i*R//2
            audio[at:at+R//2] = (wave*np.exp(-10*time))[:, None]
        rows = suggestions(audio.tobytes())
        self.assertTrue(any(row.get('kind') == 'musical' and row['beats'] == 24
                            and 36.8 < row['start'] < 39.1 for row in rows))

    def test_long_return_alongside_shorter_phrase(self):
        time = np.arange(R//2)/R
        rng = np.random.default_rng(16)
        notes = rng.integers(0, 12, 120)
        notes[88:100] = notes[8:20]
        notes[56:68] = notes[32:44]
        audio = np.zeros((60*R, 2), dtype='<f')
        for i, note in enumerate(notes):
            wave = np.sin(2*np.pi*220*2**(note/12)*time + rng.uniform(0, 6))
            audio[i*R//2:(i+1)*R//2] = (wave*np.exp(-10*time))[:, None]
        rows = suggestions(audio.tobytes())
        self.assertEqual(rows[0]['beats'], 80)
        self.assertTrue(any(row.get('beats') == 24 for row in rows))

    def test_shared_backing_and_pulse_with_unrelated_melody(self):
        time = np.arange(R//2)/R
        rng = np.random.default_rng(59)
        audio = np.zeros((48*R, 2), dtype='<f')
        # Each eleven-note block uses a different interval modulo 11.
        # Returning to the first note completes the cycle without reusing a pair.
        for i in range(96):
            note = 1 + (i % 11)*(1 + i // 11) % 11
            backing = np.sin(2*np.pi*220*time + rng.uniform(0, 6))
            melody = np.sin(2*np.pi*440*2**(note/12)*time + rng.uniform(0, 6))
            wave = (backing + 0.6*melody)*np.exp(-5*time)
            audio[i*R//2:(i+1)*R//2] = wave[:, None]
        self.assertFalse(any(row.get('kind') == 'musical' and not row['projected']
                             for row in suggestions(audio.tobytes())))

    def test_quiet_joins_are_review_only_without_repeat_scores(self):
        audio = np.random.default_rng(7).normal(0, 0.1, (36 * R, 2)).astype('<f')
        for second in (0, 6, 19, 34):
            audio[second*R:(second+1)*R] *= 0.02
        audio[35*R:] = 0
        results = suggestions(audio.tobytes())
        self.assertEqual(len(results), 2)
        for row, ending in zip(results, (34, 19)):
            self.assertEqual(row['kind'], 'quiet')
            self.assertNotIn('similarity', row)
            self.assertTrue(6.7 < row['start'] < 7)
            self.assertTrue(ending < row['end'] < ending + 1)
            self.assertEqual(len(row['startWave'][0]), 2881)

    def test_unrelated_audio_and_silence(self):
        noise = np.random.default_rng(4).normal(0, 0.1, (32 * R, 2)).astype('<f')
        self.assertEqual(suggestions(noise.tobytes()), [])
        self.assertEqual(suggestions(bytes(noise.nbytes)), [])


if __name__ == '__main__':
    unittest.main()
