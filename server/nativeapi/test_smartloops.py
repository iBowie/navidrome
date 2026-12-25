import unittest

import numpy as np

from smartloops import R, scan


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

    def test_unrelated_audio_and_silence(self):
        noise = np.random.default_rng(4).normal(0, 0.1, (32 * R, 2)).astype('<f')
        self.assertEqual(scan(noise.tobytes()), [])
        self.assertEqual(scan(bytes(noise.nbytes)), [])


if __name__ == '__main__':
    unittest.main()
