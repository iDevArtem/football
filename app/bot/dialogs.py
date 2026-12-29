import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timezone

from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.fsm.storage.base import StorageKey
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message
from bson import ObjectId

from app.bot import access
from app.bot.keyboards import admin_game_keyboard, friends_payment_keyboard
from app.config import settings as config
from app.services.game_money import free_game
from app.services.game_registration import REGISTRATION_CLOSED
from app.db import mongo
from app.repositories import (
    games as game_store,
    participants as participant_store,
    payments as payment_store,
    users as user_store,
)


logger = logging.getLogger(__name__)


# FSM в aiogram по умолчанию привязан к паре user+chat.
# Когда кнопку нажимают в группе, а имя друга вводят в личке, state может не совпасть.
# Поэтому для приватного ввода держим короткое pending-состояние по user_id с TTL.
PENDING_FRIEND_INPUTS: dict[int, dict] = {}
PENDING_CARD_INPUTS: dict[int, dict] = {}
PENDING_DURATION_INPUTS: dict[int, dict] = {}
PENDING_FINISH_INPUTS: dict[int, dict] = {}
PENDING_ROSTER_VERIFICATIONS: dict[int, dict] = {}
# Когда пользователь нажал кнопку в группе, но бот еще не может писать ему в личку,
# сохраняем намерение и продолжаем после /start в личке.
PENDING_PRIVATE_ACTIONS: dict[int, dict] = {}

_PENDING_TTL_SECONDS = 1800


def set_pending(store: dict[int, dict], user_id: int, data: dict) -> None:
    payload = dict(data)
    payload["_ts"] = datetime.now(timezone.utc).timestamp()
    store[user_id] = payload


def get_pending(store: dict[int, dict], user_id: int, *, ttl_seconds: int = _PENDING_TTL_SECONDS) -> dict | None:
    data = store.get(user_id)
    if not data:
        return None
    ts = data.get("_ts")
    if isinstance(ts, (int, float)) and (datetime.now(timezone.utc).timestamp() - ts) > ttl_seconds:
        store.pop(user_id, None)
        return None
    return data


def clear_user_pending_inputs(user_id: int) -> None:
    PENDING_FRIEND_INPUTS.pop(user_id, None)
    PENDING_CARD_INPUTS.pop(user_id, None)
    PENDING_DURATION_INPUTS.pop(user_id, None)
    PENDING_FINISH_INPUTS.pop(user_id, None)


async def reset_private_input(state: FSMContext | None, uid: int) -> None:
    """Новый запрос из группы тоже заменяет предыдущий диалог в личке."""
    clear_user_pending_inputs(uid)
    if state is None:
        return
    if isinstance(state, FSMContext) and state.key.chat_id != uid:
        key = StorageKey(bot_id=state.key.bot_id, chat_id=uid, user_id=uid)
        state = FSMContext(storage=state.storage, key=key)
    await state.clear()


class AddFriendState(StatesGroup):
    waiting_name = State()


class AdminCardState(StatesGroup):
    waiting_card = State()


class AdminPaymentDurationState(StatesGroup):
    waiting_duration = State()


class AdminEditState(StatesGroup):
    waiting_value = State()
    waiting_location = State()


class AdminFinishGameState(StatesGroup):
    waiting_content = State()


async def delete_message_safely(message: Message) -> None:
    try:
        res = message.delete()
        if hasattr(res, "__await__"):
            await res
    except (TelegramBadRequest, Exception):
        pass


async def temporary_reply(message: Message, text: str, *, seconds: int = 4) -> None:
    # Slash-команда не может показать Telegram alert. Alert доступен только для callback-кнопок.
    # Поэтому для команд удаляем команду и показываем короткое сообщение, которое затем удаляется.
    try:
        sent = await message.answer(text)
        await asyncio.sleep(seconds)
        await sent.delete()
    except TelegramBadRequest:
        pass


async def cleanup_friend_input(message: Message, data: dict) -> None:
    try:
        await message.delete()
    except TelegramBadRequest:
        pass
    prompt_chat_id = data.get("prompt_chat_id")
    prompt_message_id = data.get("prompt_message_id")
    if prompt_chat_id and prompt_message_id:
        try:
            await message.bot.delete_message(chat_id=prompt_chat_id, message_id=prompt_message_id)
        except TelegramBadRequest:
            pass


async def send_private_message(bot, user_id: int, text: str, **kwargs):
    try:
        res = bot.send_message(chat_id=user_id, text=text, **kwargs)
        if hasattr(res, "__await__"):
            return await res
        return res
    except (TelegramForbiddenError, TelegramBadRequest, TelegramRetryAfter) as exc:
        logger.warning("Failed to send private message to user %s: %s", user_id, exc)
        return None


ADMIN_MENU_TEXT = (
    "⚙️ Управление игрой\n\n"
    "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически."
)


def admin_markup(game: dict, can_manage_orgs: bool) -> InlineKeyboardMarkup:
    return admin_game_keyboard(
        str(game["_id"]),
        friends_allowed=game.get("friends_allowed", False),
        status=game.get("status"),
        is_public=bool(game.get("is_public", False)),
        can_manage_orgs=can_manage_orgs,
        free=free_game(game),
        training=game.get("kind") in ("training", "practice"),
    )


async def send_private_admin_menu(bot, tg_chat_id: int, game: dict, *, user: dict | None = None):
    db = mongo.get_db()
    user_doc = user
    if user_doc is None:
        user_doc = await access.safe_get_user_by_tg(user_store.UserRepository(db), tg_chat_id)
    can_manage_orgs = (
        await access.can_edit_organizers(db, user_doc, game)
        if isinstance(user_doc, dict)
        else access.is_admin(tg_chat_id)
    )
    return await send_private_message(
        bot, tg_chat_id, ADMIN_MENU_TEXT, reply_markup=admin_markup(game, can_manage_orgs),
    )


async def send_private_friends_payment_menu(
    bot,
    tg_chat_id: int,
    game_id: str,
    *,
    user_id: ObjectId | str | None = None,
):
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    participants_repo = participant_store.ParticipantRepository(db)
    pay_repo = payment_store.PaymentRepository(db)

    user_oid = access.to_object_id(user_id)
    if user_oid is None:
        user_doc = await access.safe_get_user_by_tg(user_store.UserRepository(db), tg_chat_id)
        user_oid = user_doc["_id"] if isinstance(user_doc, dict) else None
    if user_oid is None:
        return "no_friends"

    friends = await participants_repo.list_friends_by_user(game_id, user_oid)
    friends = [friend for friend in friends if friend.get("status") in ("confirmed", "reserve")]
    if not friends:
        return "no_friends"

    game = await game_repo.get(game_id)
    price = game.get("price", 0) if game else 0
    payments = await pay_repo.list_by_game(game_id)
    payments_by_participant_id = {str(payment["participant_id"]): payment for payment in payments}
    sent = await send_private_message(
        bot,
        tg_chat_id,
        (
            "👥 <b>Оплата друзей</b>\n\n"
            f"💰 К оплате: <b>{price} грн</b> с игрока\n"
            "Выберите «💳 Карта» или «💸 Наличка» под нужным другом. Повторное нажатие отменяет отметку."
        ),
        reply_markup=friends_payment_keyboard(game_id, friends, payments_by_participant_id, price_per_player=price),
        parse_mode="HTML",
    )
    return sent


async def process_pending_private_action(message: Message, db_user: dict | None = None) -> bool:
    if message.chat.type != "private" or not message.from_user:
        return False

    action = PENDING_PRIVATE_ACTIONS.pop(message.from_user.id, None)
    if not action:
        return False

    db = mongo.get_db()
    user_doc = db_user if isinstance(db_user, dict) else await access.resolve_user(db, message.from_user, mark_bot_started=True)

    if action.get("type") == "friends_payment":
        result = await send_private_friends_payment_menu(
            message.bot,
            message.from_user.id,
            action["game_id"],
            user_id=user_doc["_id"],
        )
        if result == "no_friends":
            await message.answer("У тебя нет друзей в основном составе этой игры.")
        elif not result:
            await message.answer("Не смог открыть оплату друзей. Попробуй нажать кнопку еще раз в группе.")
        return True

    if action.get("type") == "open_admin_menu":
        game_id = action["game_id"]
        game = await game_store.GameRepository(db).get(game_id)
        if not game:
            await message.answer("Игра не найдена.")
            return True
        if not await access.can_manage_match(db, user_doc, game):
            await message.answer("Управление доступно только организатору.")
            return True
        await send_private_admin_menu(message.bot, message.from_user.id, game, user=user_doc)
        return True

    if action.get("type") == "add_friend":
        game_id = action["game_id"]
        game = await game_store.GameRepository(db).get(game_id)
        if not game or game.get("status") in {"cancelled", *REGISTRATION_CLOSED, "game_started", "finished", "closed", "payment_collection"}:
            await message.answer("Эта игра сейчас недоступна для записи друзей.")
            return True
        if not access.can_add_friends_now(game):
            await message.answer("Время добавления друзей для этой игры еще не наступило.")
            return True
        participants_repo = participant_store.ParticipantRepository(db)
        count = await participants_repo.count_friends_by_user(game_id, user_doc["_id"])
        max_friends = config.get_settings().max_friends_per_game
        if count >= max_friends:
            await message.answer(f"Достигнут лимит друзей ({max_friends}).")
            return True
        prompt = await message.answer("Введите имя друга одним сообщением:")
        pending_data = {
            "game_id": game_id,
            "prompt_chat_id": prompt.chat.id,
            "prompt_message_id": prompt.message_id,
        }
        set_pending(PENDING_FRIEND_INPUTS, message.from_user.id, pending_data)
        return True

    return False


async def update_prompt(message: Message, message_id: int | None, text: str, markup: InlineKeyboardMarkup) -> None:
    if message_id:
        try:
            await message.bot.edit_message_text(
                chat_id=message.chat.id, message_id=message_id, text=text, reply_markup=markup, parse_mode="HTML",
            )
            return
        except TelegramBadRequest:
            pass
    await message.answer(text, reply_markup=markup, parse_mode="HTML")


@dataclass
class AdminMenu:
    """Меню организатора открывается отдельно от карточки матча и группового чата."""

    callback: CallbackQuery
    game_repo: game_store.GameRepository
    game_id: str
    user: dict

    def _can_edit(self, game: dict | None) -> bool:
        message = self.callback.message
        if not message or access.is_group_chat(message):
            return False
        for source, key in (("messages", "chat_id"), ("dm_messages", "telegram_id")):
            for card in (game or {}).get(source, []):
                if card.get(key) == message.chat.id and card.get("message_id") == message.message_id:
                    return False
        return True

    async def refresh(self, success: str | None = None) -> None:
        """Показать меню и один раз ответить на нажатие кнопки."""
        callback = self.callback
        fresh = await self.game_repo.get(self.game_id)
        if not fresh:
            await callback.answer("Игра не найдена", show_alert=True)
            return
        if self._can_edit(fresh):
            markup = admin_markup(fresh, await access.can_edit_organizers(mongo.get_db(), self.user, fresh))
            try:
                await callback.message.edit_text(ADMIN_MENU_TEXT, reply_markup=markup, parse_mode="HTML")
            except TelegramBadRequest:
                try:
                    await callback.message.edit_reply_markup(reply_markup=markup)
                except TelegramBadRequest:
                    pass
        else:
            uid = callback.from_user.id
            if not await send_private_admin_menu(callback.bot, uid, fresh, user=self.user):
                PENDING_PRIVATE_ACTIONS[uid] = {"type": "open_admin_menu", "game_id": self.game_id}
                await callback.answer(
                    "Нажми /start в личке с ботом, чтобы открыть управление игрой!",
                    show_alert=True,
                )
                return
            if not callback.message or access.is_group_chat(callback.message):
                success = success or "Управление отправил в личку"
        if success:
            await callback.answer(success)
        else:
            await callback.answer()

    async def prompt(self, text: str, markup: InlineKeyboardMarkup) -> None:
        if await self.edit(text, markup) is not False:
            await self.callback.answer()

    async def edit(self, text: str, markup) -> int | bool | None:
        callback = self.callback
        uid = callback.from_user.id
        fresh = await self.game_repo.get(self.game_id)
        if not self._can_edit(fresh):
            sent = await send_private_message(callback.bot, uid, text, reply_markup=markup, parse_mode="HTML")
            if not sent:
                await callback.answer("Напиши боту /start в личке, чтобы открыть управление", show_alert=True)
                return False
            return getattr(sent, "message_id", None)
        try:
            await callback.message.edit_text(text, reply_markup=markup, parse_mode="HTML")
        except TelegramBadRequest as exc:
            if "not modified" not in str(exc).lower():
                logger.warning("Failed to edit admin message: %s", exc)
        return getattr(callback.message, "message_id", None)
