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
