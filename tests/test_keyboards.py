import unittest
from datetime import datetime, timezone
from bson import ObjectId
from app.bot.keyboards import (
    broadcast_groups_keyboard,
    admin_game_keyboard,
    friends_cancel_keyboard,
    game_keyboard,
    organizers_menu_keyboard,
    transfer_ownership_keyboard,
    transfer_confirm_keyboard,
    my_games_keyboard,
)


class TestKeyboards(unittest.TestCase):
    def test_broadcast_keyboard_callbacks_under_64_bytes(self):
        game_id = "64a8b79f2e3d4c5b6a7b8c9d"
        chats = [
            {"chat_id": -1001234567890, "title": "Основной состав"},
            {"chat_id": -1009876543210, "title": "Резервный состав"},
        ]
        linked_chat_ids = {-1001234567890}
        kb = broadcast_groups_keyboard(game_id, chats, linked_chat_ids)
        
        button_texts = []
        callbacks = []
        share_btns = []
        for row in kb.inline_keyboard:
            for btn in row:
                button_texts.append(btn.text)
                if btn.callback_data is not None:
                    callbacks.append(btn.callback_data)
                    self.assertLessEqual(len(btn.callback_data.encode("utf-8")), 64)
                if btn.switch_inline_query_chosen_chat is not None:
                    share_btns.append(btn)

        self.assertEqual(len(share_btns), 1)
        self.assertEqual(share_btns[0].text, "📤 Поделиться в чат")
        self.assertEqual(share_btns[0].switch_inline_query_chosen_chat.query, f"game_{game_id}")
        self.assertTrue(share_btns[0].switch_inline_query_chosen_chat.allow_user_chats)
        self.assertTrue(share_btns[0].switch_inline_query_chosen_chat.allow_group_chats)

        self.assertTrue(any("Опубликовать во всех" in t for t in button_texts))
        self.assertTrue(any("Переотправить во всех" in t for t in button_texts))
        self.assertTrue(any("✅" in t and "Основной состав" in t for t in button_texts))
        self.assertTrue(any("🔄 Вниз" in t for t in button_texts))
        self.assertTrue(any("➕" in t and "Резервный состав" in t for t in button_texts))
        self.assertIn(f"admin:{game_id}:pub_all", callbacks)
        self.assertIn(f"admin:{game_id}:repub_all", callbacks)
        self.assertIn(f"admin:{game_id}:unpub:-1001234567890", callbacks)
        self.assertIn(f"admin:{game_id}:repub:-1001234567890", callbacks)
        self.assertIn(f"admin:{game_id}:pub:-1009876543210", callbacks)

    def test_broadcast_groups_keyboard_empty_chats(self):
        game_id = "64a8b79f2e3d4c5b6a7b8c9d"
        kb = broadcast_groups_keyboard(game_id, [], set())
        buttons = [btn for row in kb.inline_keyboard for btn in row]
        texts = [btn.text for btn in buttons]
        callbacks = [btn.callback_data for btn in buttons if btn.callback_data is not None]

        self.assertIn("📤 Поделиться в чат", texts)
        self.assertIn("⚙️ Меню игры", texts)
        self.assertNotIn("📢 Опубликовать во всех", texts)
        self.assertIn(f"admin:{game_id}:settings", callbacks)

    def test_admin_keyboard_includes_broadcast(self):
        game_id = "64a8b79f2e3d4c5b6a7b8c9d"
        kb = admin_game_keyboard(game_id, friends_allowed=False, status="registration_open")
        callbacks = [btn.callback_data for row in kb.inline_keyboard for btn in row]
        self.assertIn(f"admin:{game_id}:broadcast_menu", callbacks)

    def test_friends_cancel_keyboard_under_64_bytes(self):
        game_id = str(ObjectId())
        friends = [
            {"_id": ObjectId(), "display_name": "Друг 1"},
            {"_id": ObjectId(), "display_name": "Друг 2"},
        ]
        kb = friends_cancel_keyboard(game_id, friends)
        for row in kb.inline_keyboard:
            for btn in row:
                cb_bytes = len(btn.callback_data.encode("utf-8"))
                self.assertLessEqual(cb_bytes, 64)
                # Ensure it's well under the limit (e.g. <= 35 bytes)
                self.assertLessEqual(cb_bytes, 35)

    def test_private_game_keyboard_includes_manage_button_for_active_and_finished_not_closed(self):
        gid = "64a8b79f2e3d4c5b6a7b8c9d"
        for st in (
            "registration_open",
            "friends_allowed",
            "full",
            "registration_closed",
            "game_started",
            "finished",
            "payment_collection",
        ):
            kb = game_keyboard(gid, friends_allowed=False, status=st, private=True)
            self.assertIsNotNone(kb, f"Expected keyboard for status {st}")
            buttons = [btn for row in kb.inline_keyboard for btn in row]
            manage_btns = [b for b in buttons if b.callback_data == f"admin:{gid}:settings"]
            self.assertEqual(len(manage_btns), 1, f"Missing manage button for status {st}")
            self.assertEqual(manage_btns[0].text, "⚙️ Управление")
            self.assertLessEqual(len(manage_btns[0].callback_data.encode("utf-8")), 64)

        for st in ("registration_closed", "game_started", "finished"):
            kb = game_keyboard(gid, friends_allowed=True, status=st, private=True)
            buttons = [btn for row in kb.inline_keyboard for btn in row]
            self.assertEqual(len(buttons), 1)
            self.assertEqual(buttons[0].callback_data, f"admin:{gid}:settings")

        for st in ("cancelled", "closed"):
            self.assertIsNone(game_keyboard(gid, friends_allowed=False, status=st, private=True))

    def test_admin_game_keyboard_includes_share_visibility_and_owner_only_orgs(self):
        gid = "64a8b79f2e3d4c5b6a7b8c9d"

        kb_private_member = admin_game_keyboard(
            gid, friends_allowed=False, status="registration_open", is_public=False, can_manage_orgs=False
        )
        btns = [btn for row in kb_private_member.inline_keyboard for btn in row]
        share_btns = [b for b in btns if b.switch_inline_query_chosen_chat is not None]
        self.assertEqual(len(share_btns), 1)
        self.assertEqual(share_btns[0].text, "📤 Поделиться в чат")
        self.assertEqual(share_btns[0].switch_inline_query_chosen_chat.query, f"game_{gid}")
        self.assertTrue(share_btns[0].switch_inline_query_chosen_chat.allow_user_chats)
        self.assertTrue(share_btns[0].switch_inline_query_chosen_chat.allow_group_chats)

        vis_btns = [b for b in btns if b.callback_data == f"admin:{gid}:toggle_public"]
        self.assertEqual(len(vis_btns), 1)
        self.assertEqual(vis_btns[0].text, "🔒 Приватная")

        orgs_btns = [b for b in btns if b.callback_data == f"admin:{gid}:orgs"]
        self.assertEqual(len(orgs_btns), 0)

        kb_public_owner = admin_game_keyboard(
            gid, friends_allowed=False, status="registration_open", is_public=True, can_manage_orgs=True
        )
        btns_owner = [btn for row in kb_public_owner.inline_keyboard for btn in row]
        vis_btns_owner = [b for b in btns_owner if b.callback_data == f"admin:{gid}:toggle_public"]
        self.assertEqual(len(vis_btns_owner), 1)
        self.assertEqual(vis_btns_owner[0].text, "🌐 Открытый сбор")

        orgs_btns_owner = [b for b in btns_owner if b.callback_data == f"admin:{gid}:orgs"]
        self.assertEqual(len(orgs_btns_owner), 1)
        self.assertEqual(orgs_btns_owner[0].text, "👥 Организаторы")

        for st in ("finished", "payment_collection"):
            kb_post = admin_game_keyboard(gid, friends_allowed=False, status=st, is_public=False, can_manage_orgs=True)
            post_btns = [btn for row in kb_post.inline_keyboard for btn in row]
            self.assertTrue(
                any(
                    b.switch_inline_query_chosen_chat is not None
                    and b.switch_inline_query_chosen_chat.query == f"game_{gid}"
                    for b in post_btns
                ),
                f"Missing share button in {st}",
            )

    def test_organizers_and_transfer_keyboards_callback_data_under_64_bytes(self):
        gid = "64a8b79f2e3d4c5b6a7b8c9d"
        big_tg_id_1 = 999999999999991  # 15-digit telegram_id
        big_tg_id_2 = 999999999999992

        co_orgs = [{"telegram_id": big_tg_id_1, "display_name": "Со-орг 1"}]
        candidates = [{"telegram_id": big_tg_id_2, "first_name": "Кандидат", "last_name": "Второй"}]

        kb_orgs = organizers_menu_keyboard(gid, co_orgs, candidates)
        orgs_cbs = [btn.callback_data for row in kb_orgs.inline_keyboard for btn in row]
        for cb in orgs_cbs:
            self.assertLessEqual(len(cb.encode("utf-8")), 64)
        self.assertIn(f"or:{gid}:{big_tg_id_1}", orgs_cbs)
        self.assertIn(f"oa:{gid}:{big_tg_id_2}", orgs_cbs)
        self.assertIn(f"admin:{gid}:transfer_menu", orgs_cbs)
        self.assertIn(f"admin:{gid}:settings", orgs_cbs)

        kb_transfer = transfer_ownership_keyboard(gid, co_orgs + candidates)
        transfer_cbs = [btn.callback_data for row in kb_transfer.inline_keyboard for btn in row]
        for cb in transfer_cbs:
            self.assertLessEqual(len(cb.encode("utf-8")), 64)
        self.assertIn(f"ot:{gid}:{big_tg_id_1}", transfer_cbs)
        self.assertIn(f"ot:{gid}:{big_tg_id_2}", transfer_cbs)
        self.assertIn(f"admin:{gid}:orgs", transfer_cbs)

        kb_confirm = transfer_confirm_keyboard(gid, big_tg_id_1)
        confirm_cbs = [btn.callback_data for row in kb_confirm.inline_keyboard for btn in row]
        for cb in confirm_cbs:
            self.assertLessEqual(len(cb.encode("utf-8")), 64)
        self.assertIn(f"oc:{gid}:{big_tg_id_1}", confirm_cbs)
        self.assertIn(f"admin:{gid}:orgs", confirm_cbs)

    def test_my_games_keyboard(self):
        gid1 = "64a8b79f2e3d4c5b6a7b8c9d"
        gid2 = "64a8b79f2e3d4c5b6a7b8c9e"
        games = [
            {
                "_id": ObjectId(gid1),
                "title": "Среда 5х5",
                "start_at": datetime(2026, 12, 9, 17, 0, tzinfo=timezone.utc),  # 19:00 Europe/Kyiv
            },
            {
                "_id": ObjectId(gid2),
                "title": "Суббота",
                "start_at": datetime(2026, 12, 12, 16, 30),  # naive UTC -> 18:30 Europe/Kyiv
            },
        ]
        kb = my_games_keyboard(games, "Europe/Kyiv")
        buttons = [btn for row in kb.inline_keyboard for btn in row]
        self.assertEqual(len(buttons), 2)
        self.assertEqual(buttons[0].callback_data, f"admin:{gid1}:settings")
        self.assertIn("Среда 5х5", buttons[0].text)
        self.assertIn("09.12", buttons[0].text)
        self.assertIn("19:00", buttons[0].text)
        self.assertEqual(buttons[1].callback_data, f"admin:{gid2}:settings")
        self.assertIn("Суббота", buttons[1].text)
        self.assertIn("12.12", buttons[1].text)
        self.assertIn("18:30", buttons[1].text)


if __name__ == "__main__":
    unittest.main()
