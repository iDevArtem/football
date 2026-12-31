from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, SwitchInlineQueryChosenChat

from app.config.limits import limits
from app.config.settings import get_settings
from app.services.game_registration import GATHERING, REGISTRATION_CLOSED, join_version


def _share_inline_button(game_id: str) -> InlineKeyboardButton:
    """Build inline share button prompting user to choose a target chat."""
    return InlineKeyboardButton(
        text="📤 Поделиться в чат",
        switch_inline_query_chosen_chat=SwitchInlineQueryChosenChat(
            query=f"game_{game_id}",
            allow_user_chats=True,
            allow_group_chats=True,
        ),
    )


def _person_label(person: dict) -> str:
    """Format a user or participant dict into a concise display label."""
    if person.get("display_name"):
        return str(person["display_name"])
    full = " ".join(p for p in [person.get("first_name"), person.get("last_name")] if p).strip()
    if full:
        return full
    tg_handle = person.get("telegram_username") or person.get("username")
    if tg_handle:
        return f"@{str(tg_handle).lstrip('@')}"
    if person.get("user_id") is not None:
        return str(person["user_id"])
    if person.get("_id") is not None:
        return str(person["_id"])
    return str(person.get("telegram_id", ""))


def _person_id_str(person: dict) -> str:
    """Extract canonical user_id string (or legacy telegram_id fallback) for callback_data."""
    if person.get("user_id") is not None:
        return str(person["user_id"])
    if person.get("_id") is not None:
        return str(person["_id"])
    return str(person.get("telegram_id", ""))


def game_keyboard(
    game_id: str,
    friends_allowed: bool,
    status: str = "registration_open",
    location: dict | None = None,
    *,
    participants: list[dict] | None = None,
    game: dict | None = None,
    private: bool = False,
) -> InlineKeyboardMarkup | None:
    if status in {"cancelled", "closed"}:
        return None

    rows = []

    if status == "payment_collection":
        rows.append([
            InlineKeyboardButton(text="💳 Карта", callback_data=f"pay:{game_id}:card"),
            InlineKeyboardButton(text="💸 Наличка", callback_data=f"pay:{game_id}:cash"),
        ])
        rows.append([
            InlineKeyboardButton(text="👥 Оплата друзей", callback_data=f"pay:{game_id}:friends"),
        ])
    elif status not in {"cancelled", *REGISTRATION_CLOSED, "closed", "game_started", "finished"}:
        label, action = "✅ Буду", "join"
        no_room = False
        if game:
            count = sum(p.get("status") == "confirmed" for p in participants or [])
            reserve = count >= game.get("max_players", 15)
            limit = game.get("reserve_limit")
            no_room = reserve and limit is not None and sum(
                p.get("status") == "reserve" for p in participants or []
            ) >= limit
            label = "🟡 В резерв" if reserve else label
            action = ("reserve:" if reserve else "join:") + join_version(game)[:24]
        join = InlineKeyboardButton(text=label, callback_data=f"game:{game_id}:{action}")
        decline = InlineKeyboardButton(text="❌ Не буду", callback_data=f"game:{game_id}:decline")
        rows.append([decline] if no_room else [join, decline])
        allow_add = not no_room and friends_allowed and get_settings().max_friends_per_game > 0
        if allow_add or any(
            p.get("type") == "friend" and p.get("status") in {"confirmed", "reserve"}
            for p in participants or []
        ):
            friends_row = []
            if allow_add:
                friends_row.append(InlineKeyboardButton(text="➕ Добавить друга", callback_data=f"game:{game_id}:add_friend"))
            friends_row.append(InlineKeyboardButton(text="➖ Отменить друга", callback_data=f"game:{game_id}:cancel_friend"))
            rows.append(friends_row)

    if private:
        rows.append([InlineKeyboardButton(text="⚙️ Управление", callback_data=f"admin:{game_id}:settings")])
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


def admin_game_keyboard(
    game_id: str,
    *,
    friends_allowed: bool,
    status: str,
    is_public: bool = False,
    can_manage_orgs: bool = False,
    free: bool = False,
    training: bool = False,
) -> InlineKeyboardMarkup | None:
    if status in {"cancelled", "closed"}:
        return None

    share_btn = _share_inline_button(game_id)
    visibility_text = "🌐 Открытый сбор" if is_public else "🔒 Приватная"
    visibility_btn = InlineKeyboardButton(text=visibility_text, callback_data=f"admin:{game_id}:toggle_public")
    orgs_btn = InlineKeyboardButton(text="👥 Организаторы", callback_data=f"admin:{game_id}:orgs")

    if status == "finished":
        rows = [
            [_after_game_button(game_id, free)],
            [share_btn],
            [InlineKeyboardButton(text="📢 Публикация в группах", callback_data=f"admin:{game_id}:broadcast_menu")],
        ]
        if can_manage_orgs:
            rows.append([orgs_btn])
        rows.append([InlineKeyboardButton(text="❌ Отменить игру", callback_data=f"admin:{game_id}:confirm_cancel")])
        return InlineKeyboardMarkup(inline_keyboard=rows)

    if status == "payment_collection":
        rows = [
            [InlineKeyboardButton(text="✅ Завершить сбор оплат", callback_data=f"admin:{game_id}:confirm_close_payments")],
            [share_btn],
            [InlineKeyboardButton(text="📢 Публикация в группах", callback_data=f"admin:{game_id}:broadcast_menu")],
        ]
        if can_manage_orgs:
            rows.append([orgs_btn])
        return InlineKeyboardMarkup(inline_keyboard=rows)

    close_text = "🔓 Открыть запись" if status in REGISTRATION_CLOSED else "🔒 Закрыть запись"
    close_action = "confirm_open_registration" if status in REGISTRATION_CLOSED else "confirm_close_registration"
    friends_text = "👥 Закрыть друзей" if friends_allowed else "👥 Открыть друзей"
    friends_action = "close_friends" if friends_allowed else "open_friends"

    rows = [
        [
            InlineKeyboardButton(text="💰 Цена", callback_data=f"admin:{game_id}:edit_price"),
        ],
        [
            InlineKeyboardButton(text="⏱️ Длительность", callback_data=f"admin:{game_id}:edit_duration"),
            InlineKeyboardButton(text="👥 Таймер друзей", callback_data=f"admin:{game_id}:edit_friends_hours"),
        ],
        [
            InlineKeyboardButton(text="📍 Локация", callback_data=f"admin:{game_id}:edit_location"),
            InlineKeyboardButton(text="📢 Клич в группах", callback_data=f"admin:{game_id}:broadcast_menu"),
        ],
        [share_btn],
        [visibility_btn, orgs_btn] if can_manage_orgs else [visibility_btn],
    ]

    if status != "game_started":
        rows[0].insert(0, InlineKeyboardButton(text="📅 Дата", callback_data=f"admin:{game_id}:edit_date"))
        if not training:
            rows.insert(1, [
                InlineKeyboardButton(text="👥 Команды", callback_data=f"admin:{game_id}:edit_teams"),
                InlineKeyboardButton(text="🏃 Игроки", callback_data=f"admin:{game_id}:edit_players"),
            ])
        if status not in REGISTRATION_CLOSED or friends_allowed:
            rows.append([InlineKeyboardButton(text=friends_text, callback_data=f"admin:{game_id}:{friends_action}")])
        rows.append([InlineKeyboardButton(text=close_text, callback_data=f"admin:{game_id}:{close_action}")])
        if status in GATHERING:
            label = "✅ Подтвердить тренировку" if training else "✅ Подтвердить игру"
            rows.insert(0, [InlineKeyboardButton(text=label, callback_data=f"admin:{game_id}:confirm_game")])
        else:
            rows.append([InlineKeyboardButton(text="▶️ Начать игру", callback_data=f"admin:{game_id}:start_game")])

    if status not in GATHERING:
        rows.append([InlineKeyboardButton(text="🏁 Завершить игру", callback_data=f"admin:{game_id}:finish_game")])
    rows.append([InlineKeyboardButton(text="❌ Отменить игру", callback_data=f"admin:{game_id}:confirm_cancel")])

    return InlineKeyboardMarkup(inline_keyboard=rows)


def _after_game_button(game_id: str, free: bool) -> InlineKeyboardButton:
    if free:
        return InlineKeyboardButton(text="В архив", callback_data=f"admin:{game_id}:confirm_archive")
    return InlineKeyboardButton(text="💳 Начать сбор оплат", callback_data=f"admin:{game_id}:confirm_payments")


def admin_post_finish_keyboard(game_id: str, *, free: bool = False) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [_after_game_button(game_id, free)],
        [InlineKeyboardButton(text="⚙️ Меню игры", callback_data=f"admin:{game_id}:settings")],
    ])


def admin_cancel_edit_keyboard(game_id: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="⬅️ Отмена", callback_data=f"admin:{game_id}:settings")],
    ])


def admin_finish_game_keyboard(game_id: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🏁 Завершить без медиа/текста", callback_data=f"admin:{game_id}:do_finish_nocomment")],
        [InlineKeyboardButton(text="⬅️ Отмена", callback_data=f"admin:{game_id}:settings")],
    ])


def card_confirmation_keyboard(game_id: str, duration_minutes: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="✅ Оставить эту карту", callback_data=f"admin:{game_id}:card_keep:{duration_minutes}")],
        [InlineKeyboardButton(text="✏️ Изменить карту", callback_data=f"admin:{game_id}:card_edit:{duration_minutes}")],
        [InlineKeyboardButton(text="⬅️ Назад", callback_data=f"admin:{game_id}:pay_dur_menu")],
    ])


def broadcast_groups_keyboard(game_id: str, chats: list[dict], linked_chat_ids: set[int]) -> InlineKeyboardMarkup:
    rows = [[_share_inline_button(game_id)]]

    if chats:
        linked_count = sum(c["chat_id"] in linked_chat_ids for c in chats)
        pub_row = []
        if len(chats) - linked_count <= limits.max_publish_chats:
            pub_row.append(
                InlineKeyboardButton(text="📢 Опубликовать во всех", callback_data=f"admin:{game_id}:pub_all")
            )
        if 0 < linked_count <= limits.max_publish_chats:
            pub_row.append(
                InlineKeyboardButton(text="🔄 Переотправить во всех", callback_data=f"admin:{game_id}:repub_all")
            )
        if pub_row:
            rows.append(pub_row)

        for chat in chats:
            cid = chat["chat_id"]
            title = chat.get("title", str(cid))
            if cid in linked_chat_ids:
                rows.append([
                    InlineKeyboardButton(text=f"✅ {title}", callback_data=f"admin:{game_id}:unpub:{cid}"),
                    InlineKeyboardButton(text="🔄 Вниз", callback_data=f"admin:{game_id}:repub:{cid}"),
                ])
            else:
                rows.append([InlineKeyboardButton(text=f"➕ {title}", callback_data=f"admin:{game_id}:pub:{cid}")])

    rows.append([InlineKeyboardButton(text="⚙️ Меню игры", callback_data=f"admin:{game_id}:settings")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def organizers_menu_keyboard(
    game_id: str,
    co_organizers: list[dict],
    candidates: list[dict],
) -> InlineKeyboardMarkup:
    """Build keyboard to remove/add co-organizers or start ownership transfer."""
    rows = []
    for co in co_organizers:
        rows.append([
            InlineKeyboardButton(
                text=f"❌ {_person_label(co)}",
                callback_data=f"or:{game_id}:{_person_id_str(co)}",
            )
        ])
    for cand in candidates:
        rows.append([
            InlineKeyboardButton(
                text=f"➕ {_person_label(cand)}",
                callback_data=f"oa:{game_id}:{_person_id_str(cand)}",
            )
        ])
    rows.append([InlineKeyboardButton(text="👑 Передать владение", callback_data=f"admin:{game_id}:transfer_menu")])
    rows.append([InlineKeyboardButton(text="⬅️ Назад", callback_data=f"admin:{game_id}:settings")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def transfer_ownership_keyboard(game_id: str, candidates: list[dict]) -> InlineKeyboardMarkup:
    """Build keyboard to select a new game owner from candidates."""
    rows = [
        [
            InlineKeyboardButton(
                text=f"👑 {_person_label(cand)}",
                callback_data=f"ot:{game_id}:{_person_id_str(cand)}",
            )
        ]
        for cand in candidates
    ]
    rows.append([InlineKeyboardButton(text="⬅️ Назад", callback_data=f"admin:{game_id}:orgs")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def transfer_confirm_keyboard(game_id: str, target_user_id) -> InlineKeyboardMarkup:
    """Build confirmation keyboard for transferring game ownership."""
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="👑 Да, передать владение", callback_data=f"oc:{game_id}:{target_user_id}")],
        [InlineKeyboardButton(text="⬅️ Отмена", callback_data=f"admin:{game_id}:orgs")],
    ])


def my_games_keyboard(games: list[dict], timezone_name: str) -> InlineKeyboardMarkup:
    """Build keyboard listing organizer's active games with local date/time."""
    tz = ZoneInfo(timezone_name)
    rows = []
    for game in games:
        gid = str(game.get("_id") or game.get("id"))
        title = game.get("title", "Матч")
        start_at = game.get("start_at")
        if isinstance(start_at, datetime):
            aware = start_at.replace(tzinfo=timezone.utc) if start_at.tzinfo is None else start_at
            dt_str = aware.astimezone(tz).strftime("%d.%m %H:%M")
            label = f"⚽ {dt_str} — {title}"
        else:
            label = f"⚽ {title}"
        rows.append([InlineKeyboardButton(text=label, callback_data=f"admin:{gid}:settings")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def admin_confirm_keyboard(game_id: str, action: str) -> InlineKeyboardMarkup:
    labels = {
        "close_registration": "🔒 Да, закрыть запись",
        "open_registration": "🔓 Да, открыть запись",
        "cancel": "❌ Да, отменить игру",
        "payments": "💳 Да, начать сбор оплат",
        "close_payments": "✅ Да, завершить сбор оплат",
    }
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=labels.get(action, "✅ Подтвердить"), callback_data=f"admin:{game_id}:do_{action}")],
        [InlineKeyboardButton(text="Назад", callback_data=f"admin:{game_id}:settings")],
    ])


def payment_duration_input_keyboard(game_id: str, back_action: str = "confirm_payments") -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="⬅️ Назад", callback_data=f"admin:{game_id}:{back_action}")],
    ])


def verify_roster_keyboard(game_id: str, participants: list[dict], excluded_ids: set[str] | None = None) -> InlineKeyboardMarkup:
    excluded = excluded_ids or set()
    rows = []
    for participant in participants:
        p_id = str(participant["_id"])
        name = participant.get("display_name", "Игрок")
        is_reserve = participant.get("status") == "reserve"
        is_friend = participant.get("type") in ("friend", "guest")
        mark = "👥 " if is_friend else ""
        reserve_mark = " (резерв)" if is_reserve else ""

        if p_id in excluded:
            if is_reserve:
                btn_text = f"🚫 {mark}{name} (резерв, не играл)"
            else:
                btn_text = f"🚫 {mark}{name} (не играл)"
        else:
            btn_text = f"✅ {mark}{name}{reserve_mark}"
        if participant.get("live_hint"):
            btn_text = f"{'☑' if p_id not in excluded else '☐'} {mark}{name}{reserve_mark} · LIVE {participant['live_hint']}"
        rows.append([
            InlineKeyboardButton(text=btn_text, callback_data=f"vr:{game_id}:{p_id}")
        ])
    playing_count = len(participants) - len(excluded)
    rows.append([
        InlineKeyboardButton(
            text=f"➡️ К расчету ({playing_count} чел)",
            callback_data=f"admin:{game_id}:pay_dur_menu",
        )
    ])
    rows.append([
        InlineKeyboardButton(text="⬅️ Назад в меню", callback_data=f"admin:{game_id}:settings")
    ])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def friends_cancel_keyboard(game_id: str, friends: list[dict]) -> InlineKeyboardMarkup:
    rows = []
    for friend in friends:
        rows.append([
            InlineKeyboardButton(
                text=f"➖ {friend['display_name']}",
                callback_data=f"fc:{friend['_id']}",
            )
        ])
    rows.append([InlineKeyboardButton(text="Назад", callback_data=f"fc_back:{game_id}")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def payment_keyboard(game_id: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="💳 Карта", callback_data=f"pay:{game_id}:card"),
                InlineKeyboardButton(text="💸 Наличка", callback_data=f"pay:{game_id}:cash"),
            ],
        ]
    )


def friends_payment_keyboard(
    game_id: str,
    friends: list[dict],
    payments_by_participant_id: dict[str, dict],
    price_per_player: int = 0,
) -> InlineKeyboardMarkup:
    """Кнопки оплаты друзей.

    Важно: Telegram callback_data ограничен 64 байтами.
    Поэтому нельзя класть в callback_data одновременно game_id и participant_id.
    Используем только participant_id, а game_id достаем из participant в обработчике.
    """
    rows = []
    for friend in friends:
        participant_id = str(friend["_id"])
        payment = payments_by_participant_id.get(participant_id)
        status = payment.get("status") if payment else "pending"
        method = payment.get("payment_method") if payment else None
        amount = payment.get("amount") if (payment and payment.get("amount") is not None) else price_per_player

        if status == "not_played":
            rows.append([InlineKeyboardButton(text=f"🚫 {friend['display_name']} (не играл)", callback_data="noop")])
            continue

        if status == "paid":
            amount_str = f" — {amount} грн" if amount else ""
            if method == "card":
                header = f"💳 {friend['display_name']}{amount_str}"
            elif method == "cash":
                header = f"💸 {friend['display_name']}{amount_str}"
            else:
                header = f"✅ {friend['display_name']}{amount_str}"
        else:
            header = f"❌ {friend['display_name']}"

        card_label = "✅ 💳 Карта" if (status == "paid" and method == "card") else "💳 Карта"
        cash_label = "✅ 💸 Наличка" if (status == "paid" and method == "cash") else "💸 Наличка"

        rows.append([InlineKeyboardButton(text=header, callback_data="noop")])
        rows.append([
            InlineKeyboardButton(text=card_label, callback_data=f"pf:{participant_id}:c"),
            InlineKeyboardButton(text=cash_label, callback_data=f"pf:{participant_id}:h"),
        ])
    rows.append([InlineKeyboardButton(text="Закрыть", callback_data=f"pfc:{game_id}")])
    return InlineKeyboardMarkup(inline_keyboard=rows)
