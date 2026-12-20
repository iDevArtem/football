"""Public validation rules shared by HTTP models, Telegram and the web client."""

from pydantic import BaseModel


class FieldLimits(BaseModel, frozen=True):
    min_players: int = 2
    max_players: int = 60
    min_teams: int = 2
    max_teams: int = 10
    min_players_per_team: int = 2
    max_players_per_team: int = 15
    min_hourly_rate: int = 0
    max_hourly_rate: int = 100000
    min_duration_minutes: int = 15
    max_duration_minutes: int = 480
    min_friends_hours: int = 0
    max_friends_hours: int = 168
    min_payment_minutes: int = 1
    max_payment_minutes: int = 600
    max_game_title_length: int = 120
    min_friend_name_length: int = 2
    max_friend_name_length: int = 64
    max_guest_name_length: int = 64
    max_finish_note_length: int = 1000
    max_cancel_reason_length: int = 300
    max_publish_chats: int = 20
    max_city_length: int = 100
    max_location_title_length: int = 120
    max_address_length: int = 240
    max_card_length: int = 64
    min_card_digits: int = 13
    max_card_digits: int = 19
    max_recipient_length: int = 120
    max_clubs_per_page: int = 100
    max_club_name_length: int = 100
    max_slug_length: int = 100
    max_description_length: int = 1000
    min_invite_uses: int = 1
    max_secondary_positions: int = 3
    max_display_name_length: int = 80
    max_specialization_length: int = 120
    max_experience_years: int = 80
    max_bio_length: int = 1000
    min_username_length: int = 3
    max_username_length: int = 32
    min_password_length: int = 8
    max_media_bytes: int = 512 * 1024


limits = FieldLimits()
