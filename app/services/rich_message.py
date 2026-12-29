import asyncio
from html import escape
import logging
from typing import Any, Optional, Union

from aiogram import Bot
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.methods.base import TelegramMethod
from aiogram.types import (
    BufferedInputFile,
    InlineKeyboardMarkup,
    InputMediaPhoto,
    InputMediaVideo,
    LinkPreviewOptions,
    Message,
)
from pydantic import BaseModel

from app.services.render import (
    format_game_caption,
    format_game_message,
    format_game_rich_blocks,
    format_game_rich_html,
    photo_caption,
)

logger = logging.getLogger(__name__)


class LocationCoords(BaseModel):
    latitude: float
    longitude: float


class InputRichBlockMap(BaseModel):
    type: str = "map"
    location: LocationCoords
    zoom: int = 15
    width: Optional[int] = 600
    height: Optional[int] = 260
    caption: Optional[str] = None


class InputRichMessage(BaseModel):
    blocks: Optional[list[dict[str, Any]]] = None
    html: Optional[str] = None
    markdown: Optional[str] = None


class SendRichMessage(TelegramMethod[Message]):
    __returning__ = Message
    __api_method__ = "sendRichMessage"

    chat_id: Union[int, str]
    rich_message: Union[InputRichMessage, dict[str, Any]]
    reply_markup: Optional[InlineKeyboardMarkup] = None
    disable_notification: Optional[bool] = None
    protect_content: Optional[bool] = None


class EditMessageRich(TelegramMethod[Union[Message, bool]]):
    __returning__ = Message
    __api_method__ = "editMessageText"

    chat_id: Optional[Union[int, str]] = None
    message_id: Optional[int] = None
    inline_message_id: Optional[str] = None
    rich_message: Union[InputRichMessage, dict[str, Any]]
    reply_markup: Optional[InlineKeyboardMarkup] = None


def build_game_rich_message(
    game: dict,
    participants: list[dict],
    payments: list[dict] | None = None,
) -> dict[str, Any] | None:
    """Формирует InputRichMessage с блоком карты RichBlockMap, если заданы координаты."""
    blocks = format_game_rich_blocks(game, participants, payments)
    if not blocks:
        return None
    return {"blocks": blocks}


def rejected_photo(error: TelegramBadRequest) -> bool:
    reason = error.message.lower()
    return any(marker in reason for marker in (
        "photo", "media_empty", "send media", "caption is too long", "image_process",
        "failed to get http url content", "wrong type of the web page content", "webpage_curl_failed",
    ))


async def send_game_message(
    bot: Bot,
    chat_id: int | str,
    game: dict,
    participants: list[dict],
    payments: list[dict] | None = None,
    reply_markup: InlineKeyboardMarkup | None = None,
    link_preview_options: LinkPreviewOptions | None = None,
    message: Message | None = None,
    photo: bytes | None = None,
) -> Message:
    """Send one group photo, or text for private chats and groups restricting media."""
    if photo and str(chat_id).startswith("-"):
        kwargs = dict(photo=BufferedInputFile(photo, filename="game.jpg"),
                      caption=photo_caption(game, participants, payments),
                      reply_markup=reply_markup, parse_mode="HTML")
        try:
            if message is not None:
                return await message.answer_photo(**kwargs)
            return await bot.send_photo(chat_id=chat_id, **kwargs)
        except TelegramBadRequest as error:
            if not rejected_photo(error):
                raise
            logger.warning("Group %s rejected game image, sending text", chat_id)
    text = format_game_message(game, participants, payments, group=str(chat_id).startswith("-"))
    if message and hasattr(message, "answer"):
        res = message.answer(
            text=text,
            reply_markup=reply_markup,
            parse_mode="HTML",
            link_preview_options=link_preview_options,
        )
        if hasattr(res, "__await__"):
            return await res
        return res

    res = bot.send_message(
        chat_id=chat_id,
        text=text,
        reply_markup=reply_markup,
        parse_mode="HTML",
        link_preview_options=link_preview_options,
    )
    if hasattr(res, "__await__"):
        return await res
    return res


async def edit_game_message(
    bot: Bot,
    chat_id: int | str,
    message_id: int,
    game: dict,
    participants: list[dict],
    payments: list[dict] | None = None,
    reply_markup: InlineKeyboardMarkup | None = None,
    link_preview_options: LinkPreviewOptions | None = None,
    photo: bytes | None = None,
    is_photo: bool = False,
) -> Message | bool:
    """Preserve the format of existing publications and their original message IDs."""
    try:
        if is_photo:
            caption = photo_caption(game, participants, payments)
            if photo:
                media = InputMediaPhoto(media=BufferedInputFile(photo, filename="game.jpg"),
                                        caption=caption, parse_mode="HTML")
                try:
                    return await bot.edit_message_media(chat_id=chat_id, message_id=message_id,
                                                        media=media, reply_markup=reply_markup)
                except TelegramBadRequest as error:
                    if not rejected_photo(error):
                        raise
                    logger.warning("Updating only the caption for group %s", chat_id)
            return await bot.edit_message_caption(chat_id=chat_id, message_id=message_id,
                                                  caption=caption,
                                                  parse_mode="HTML", reply_markup=reply_markup)
        text = format_game_message(game, participants, payments, group=str(chat_id).startswith("-"))
        res = bot.edit_message_text(
            chat_id=chat_id,
            message_id=message_id,
            text=text,
            reply_markup=reply_markup,
            parse_mode="HTML",
            link_preview_options=link_preview_options,
        )
        if hasattr(res, "__await__"):
            return await res
        return res
    except TelegramBadRequest as e:
        err_text = str(e).lower()
        if "not modified" in err_text:
            return True
        raise


async def broadcast_media_report(
    bot: Bot,
    chat_ids: list[int],
    media_items: list[dict],
    finish_note: str | None = None,
) -> None:
    """Отправляет фотоотчет (одно фото/видео или альбом) во все привязанные группы игры."""
    if not media_items or not chat_ids:
        return

    caption = "📸 <b>Фотоотчет с матча</b>"
    if finish_note:
        clean_note = str(finish_note).strip()
        if len(clean_note) > 900:
            clean_note = clean_note[:899].rstrip() + "…"
        caption += f"\n\n{escape(clean_note)}"

    is_single = len(media_items) == 1
    for cid in chat_ids:
        async def _send_once(target_cid: int) -> None:
            if is_single:
                item = media_items[0]
                if item.get("type") == "video":
                    await bot.send_video(
                        chat_id=target_cid,
                        video=item["file_id"],
                        caption=caption,
                        parse_mode="HTML",
                    )
                else:
                    await bot.send_photo(
                        chat_id=target_cid,
                        photo=item["file_id"],
                        caption=caption,
                        parse_mode="HTML",
                    )
            else:
                group = []
                for idx, item in enumerate(media_items[:10]):
                    MediaClass = InputMediaVideo if item.get("type") == "video" else InputMediaPhoto
                    if idx == 0:
                        group.append(MediaClass(media=item["file_id"], caption=caption, parse_mode="HTML"))
                    else:
                        group.append(MediaClass(media=item["file_id"]))
                await bot.send_media_group(chat_id=target_cid, media=group)

        try:
            await _send_once(cid)
        except TelegramRetryAfter as e:
            retry_after = min(float(getattr(e, "retry_after", 1) or 1), 10.0)
            logger.warning("Rate limited sending media report to chat %s; retrying after %.1fs", cid, retry_after)
            await asyncio.sleep(retry_after)
            try:
                await _send_once(cid)
            except Exception as retry_exc:
                logger.warning("Retry failed for media report to chat %s: %s", cid, retry_exc)
        except (TelegramBadRequest, TelegramForbiddenError, Exception) as e:
            logger.warning("Failed to send media report to chat %s: %s", cid, e)
