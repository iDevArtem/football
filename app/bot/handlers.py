from aiogram import F, Router
from aiogram.filters import Command
from aiogram.types import CallbackQuery

from app.bot import dialogs
from app.bot.admin import admin_callback
from app.bot.cards import handle_chosen_inline_result, handle_inline_query
from app.bot.collection import (
    admin_card_input, admin_payment_duration_input, finance_cmd, payments,
    toggle_roster_verification,
)
from app.bot.commands import (
    cancel_game, close_friends, close_registration, current_game, game_settings, my_games_cmd,
    new_game, open_friends, open_registration,
)
from app.bot.dialogs import (
    AddFriendState, AdminCardState, AdminEditState, AdminFinishGameState,
    AdminPaymentDurationState,
)
from app.bot.editing import (
    admin_edit_location_pin, admin_edit_location_text, admin_edit_value, admin_edit_venue,
    edit_date, edit_players, edit_price, edit_teams,
)
from app.bot.entry import handle_telegram_login_callback, on_my_chat_member, start
from app.bot.finish import admin_finish_game_content, finish_game_cmd
from app.bot.organizers import organizer_callback
from app.bot.payments import friend_payment_callback, friend_payment_close_callback, payment_callback
from app.bot.roster import add_friend_name, friend_callback, game_callback, private_pending_friend_name


router = Router()


async def noop_callback(callback: CallbackQuery) -> None:
    await callback.answer()


# aiogram останавливается на первом подходящем обработчике. Сохраняем приоритет
# команд над вводом в личке и порядок резервных фильтров / состояний FSM.
router.my_chat_member.register(on_my_chat_member)
router.message.register(start, Command("start"))
router.callback_query.register(handle_telegram_login_callback, F.data.startswith("tgauth:"))

router.message.register(my_games_cmd, Command("my_games"))
router.message.register(new_game, Command("new_game"))
router.message.register(current_game, Command("current_game"))
router.message.register(game_settings, Command("game_settings"))
router.message.register(open_friends, Command("open_friends"))
router.message.register(close_friends, Command("close_friends"))
router.message.register(close_registration, Command("close_registration"))
router.message.register(open_registration, Command("open_registration"))
router.message.register(cancel_game, Command("cancel_game"))
router.message.register(edit_date, Command("edit_date"))
router.message.register(edit_price, Command("edit_price"))
router.message.register(edit_teams, Command("edit_teams"))
router.message.register(edit_players, Command("edit_players"))
router.message.register(finance_cmd, Command("finance"))
router.message.register(payments, Command("payments"))
router.message.register(finish_game_cmd, Command("finish_game"))

router.callback_query.register(admin_callback, F.data.startswith("admin:"))
router.callback_query.register(organizer_callback, F.data.startswith(("oa:", "or:", "ot:", "oc:")))
router.callback_query.register(game_callback, F.data.startswith("game:"))
router.callback_query.register(
    friend_callback, F.data.startswith("friend:") | F.data.startswith("fc:") | F.data.startswith("fc_back:"),
)

router.message.register(add_friend_name, F.chat.type == "private", AddFriendState.waiting_name)
router.message.register(admin_edit_value, F.chat.type == "private", AdminEditState.waiting_value)
router.message.register(
    admin_finish_game_content, F.chat.type == "private",
    lambda message: message.from_user and dialogs.get_pending(dialogs.PENDING_FINISH_INPUTS, message.from_user.id) is not None,
)
router.message.register(admin_finish_game_content, F.chat.type == "private", AdminFinishGameState.waiting_content)
router.message.register(admin_edit_venue, F.chat.type == "private", AdminEditState.waiting_location, F.venue)
router.message.register(admin_edit_location_pin, F.chat.type == "private", AdminEditState.waiting_location, F.location)
router.message.register(admin_edit_location_text, F.chat.type == "private", AdminEditState.waiting_location, F.text)
router.message.register(
    admin_payment_duration_input, F.chat.type == "private",
    lambda message: message.from_user and dialogs.get_pending(dialogs.PENDING_DURATION_INPUTS, message.from_user.id) is not None,
)
router.message.register(admin_payment_duration_input, F.chat.type == "private", AdminPaymentDurationState.waiting_duration)
router.message.register(
    admin_card_input, F.chat.type == "private",
    lambda message: message.from_user and dialogs.get_pending(dialogs.PENDING_CARD_INPUTS, message.from_user.id) is not None,
)
router.message.register(admin_card_input, F.chat.type == "private", AdminCardState.waiting_card)
router.message.register(
    private_pending_friend_name, F.chat.type == "private",
    lambda message: message.from_user and dialogs.get_pending(dialogs.PENDING_FRIEND_INPUTS, message.from_user.id) is not None,
)

router.callback_query.register(toggle_roster_verification, F.data.startswith("vr:"))
router.callback_query.register(payment_callback, F.data.startswith("pay:"))
router.callback_query.register(friend_payment_close_callback, F.data.startswith("pfc:"))
router.callback_query.register(friend_payment_callback, F.data.startswith("pf:"))
router.callback_query.register(noop_callback, F.data == "noop")
router.inline_query.register(handle_inline_query)
router.chosen_inline_result.register(handle_chosen_inline_result)
