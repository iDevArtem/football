import unittest
import math

from app.bot.keyboards import payment_duration_input_keyboard


class TestPaymentDuration(unittest.IsolatedAsyncioTestCase):
    def test_payment_duration_input_keyboard(self):
        game_id = "64a8b79f2e3d4c5b6a7b8c9d"
        kb = payment_duration_input_keyboard(game_id)
        self.assertEqual(len(kb.inline_keyboard), 1)
        btn = kb.inline_keyboard[0][0]
        self.assertIn("Назад", btn.text)
        self.assertEqual(btn.callback_data, f"admin:{game_id}:confirm_payments")
        for row in kb.inline_keyboard:
            for b in row:
                self.assertLessEqual(len(b.callback_data.encode("utf-8")), 64)

    def test_cost_splitting_math_rounds_cleanly(self):
        hourly_rate = 600
        self.assertEqual(round((90 / 60) * hourly_rate), 900)
        self.assertEqual(round((105 / 60) * hourly_rate), 1050)
        # 80 / 60 * 600 = 799.9999999999999 -> must round to 800, never truncate to 799
        self.assertEqual(round((80 / 60) * hourly_rate), 800)

        self.assertEqual(math.ceil(900 / 12), 75)
        self.assertEqual(math.ceil(900 / 14), 65)
        self.assertEqual(math.ceil(900 / 10), 90)


if __name__ == "__main__":
    unittest.main()
