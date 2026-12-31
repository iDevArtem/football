// frontend/src/types/domain.ts

export type PositionCode = "GK" | "DEF" | "MID" | "FWD";
export type PreferredFoot = "right" | "left" | "both";
export type ClubRole = "owner" | "manager" | "coach" | "player";
export type ClubVisibility = "public" | "private";
export type MembershipStatus = "active" | "pending" | "rejected" | "left" | "banned";

export interface PlayerProfile {
  shirt_number?: number | null;
  flank?: "left" | "right" | null;
  card_club?: string | null;
  primary_position: PositionCode | null;
  secondary_positions: PositionCode[];
  preferred_foot: PreferredFoot | null;
}

export interface CoachProfile {
  specialization: string | null;
  experience_years: number | null;
  bio: string | null;
}

export interface AuthProviders {
  login: boolean;
  password: boolean;
  email: boolean;
  google: boolean;
  telegram: boolean;
}

export interface User {
  show_coach?: boolean;
  id: string;
  username?: string | null;
  display_name: string;
  first_name: string;
  last_name?: string | null;
  avatar_url?: string | null;
  city?: string | null;
  bio?: string | null;
  email?: string | null;
  email_verified: boolean;
  is_verified: boolean;
  telegram_id?: number | null;
  telegram_username?: string | null;
  bot_started: boolean;
  notify_dm_games: boolean;
  is_super_admin: boolean;
  role: "player" | "admin";
  player_profile: PlayerProfile;
  coach_profile: CoachProfile;
  providers: AuthProviders;
  default_payment_details?: {
    card_number: string;
    recipient: string;
  };
  default_location?: ClubLocation | null;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface FieldLimits {
  min_players: number;
  max_players: number;
  min_teams: number;
  max_teams: number;
  min_players_per_team: number;
  max_players_per_team: number;
  min_hourly_rate: number;
  max_hourly_rate: number;
  min_duration_minutes: number;
  max_duration_minutes: number;
  min_friends_hours: number;
  max_friends_hours: number;
  min_payment_minutes: number;
  max_payment_minutes: number;
  max_game_title_length: number;
  min_friend_name_length: number;
  max_friend_name_length: number;
  max_guest_name_length: number;
  max_finish_note_length: number;
  max_cancel_reason_length: number;
  max_publish_chats: number;
  max_city_length: number;
  max_location_title_length: number;
  max_address_length: number;
  max_card_length: number;
  min_card_digits: number;
  max_card_digits: number;
  max_recipient_length: number;
  max_clubs_per_page: number;
  max_club_name_length: number;
  max_slug_length: number;
  max_description_length: number;
  min_invite_uses: number;
  max_secondary_positions: number;
  max_display_name_length: number;
  max_specialization_length: number;
  max_experience_years: number;
  max_bio_length: number;
  min_username_length: number;
  max_username_length: number;
  min_password_length: number;
  max_media_bytes: number;
  max_active_games_per_user: number;
}

export interface AppPublicConfig {
  workspaces?: { coach?: string; venue?: string };
  limits?: FieldLimits;
  bot_username: string;
  webapp_url: string;
  google_client_id: string;
  providers: AuthProviders;
}

export interface ClubLocation {
  setting?: "Зал" | "Улица";
  hint?: string;
  title?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface ClubSummary {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  city?: string | null;
  logo_url?: string | null;
  visibility: ClubVisibility;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  members_count?: number;
  membership_id?: string;
  status?: MembershipStatus;
  roles?: ClubRole[];
  joined_via?: string | null;
  my_status: MembershipStatus | null;
  my_roles: ClubRole[];
}

export interface ClubDetail extends ClubSummary {
  created_by?: string | null;
  default_location?: ClubLocation | null;
  default_hourly_rate?: number;
  default_duration_minutes?: number;
  default_max_players?: number;
  rating_metrics?: Record<string, unknown> | null;
}

export interface ClubMember {
  id: string;
  club_id: string;
  user_id: string;
  display_name: string;
  avatar_url?: string | null;
  player_profile: PlayerProfile;
  coach_profile: CoachProfile;
  roles: ClubRole[];
  status: MembershipStatus;
  joined_via?: string | null;
  created_at?: string | null;
}

export interface ClubInvite {
  id: string;
  club_id: string;
  token: string;
  default_roles: ClubRole[];
  max_uses?: number | null;
  uses_count: number;
  expires_at?: string | null;
  is_active: boolean;
  created_at?: string | null;
}

export interface ClubInvitePreview {
  club_id: string;
  club_name: string;
  club_slug: string;
  club_logo_url?: string | null;
  club_city?: string | null;
  club_visibility: ClubVisibility;
  default_roles: ClubRole[];
  expires_at?: string | null;
}

export interface AcceptInviteResponse {
  club_id: string;
  club_name: string;
  club_slug: string;
  membership: ClubMember;
}

export interface ClubChat {
  chat_id: number;
  title: string;
  type: string;
  club_id?: string | null;
  is_active: boolean;
}

export interface SharedClubInfo {
  id: string;
  name: string;
  slug: string;
  logo_url?: string | null;
  city?: string | null;
  roles: ClubRole[];
}

export interface PublicPlayerProfile {
  limited?: boolean;
  id: string;
  display_name: string;
  first_name: string;
  last_name?: string | null;
  avatar_url?: string | null;
  city?: string | null;
  bio?: string | null;
  player_profile: PlayerProfile;
  coach_profile: CoachProfile;
  shared_clubs: SharedClubInfo[];
}

export interface GameParticipant {
  id: string;
  type: "player" | "friend" | "guest";
  user_id: string | null;
  added_by_user_id: string | null;
  display_name: string;
  is_masked: boolean;
  primary_position: PositionCode | null;
  secondary_positions: PositionCode[];
  avatar_url: string | null;
  status: "confirmed" | "reserve" | "declined" | "removed";
  position: number;
  queue_number?: number | null;
  payment_status?: "paid" | "not_played" | "unpaid" | "pending";
  payment_method?: "card" | "cash" | null;
  payment_amount?: number | null;
  payment_parts?: Record<"card" | "cash" | "other", number>;
  confirmed_by_user?: boolean;
  confirmed_by_admin?: boolean;
}

export interface StartPaymentRequest {
  duration_minutes: number;
  hourly_rate: number;
  card_number: string;
  card_recipient: string;
  expected_roster: Record<string, "confirmed" | "reserve">;
  expected_not_played_ids: string[];
  excluded_participant_ids: string[];
}

export interface GameLinkedChat {
  chat_id: number;
  title: string;
}

export interface PaymentSummary {
  playing: number;
  paid: number;
  charged_minor: number;
  collected_minor: number;
}

export type GameKind = "match" | "training" | "practice" | "pickup";

export interface GameSummary {
  price_pending?: boolean;
  fixed_fee?: boolean;
  reserve_limit?: number | null;
  friends_open_after_hours?: number;
  club_logo_url?: string | null;
  coach?: string;
  team_format?: boolean;
  target_players?: number | null;
  payment_timing?: "before" | "after";
  live_active?: boolean;
  advance_minor?: number;
  can_collect_advance?: boolean;
  kind?: GameKind;
  program?: string;
  flexible_capacity?: boolean;
  join_version?: string;
  payment_summary?: PaymentSummary;
  my_payment?: { debt: number; refund_due: number; friends: number };
  live_summary?: import("./live").LiveSummary;
  id: string;
  club_id: string | null;
  club_name: string | null;
  city?: string | null;
  title: string;
  start_at: string;
  status: string;
  status_label: string;
  max_players: number;
  teams_count?: number | null;
  players_per_team?: number | null;
  confirmed_count: number;
  reserve_count: number;
  format_description: string;
  friends_allowed: boolean;
  friends_allowed_after?: string | null;
  duration_minutes: number;
  hourly_rate: number;
  price: number;
  total_cost?: number | null;
  score?: [number, number];
  finish_note?: string | null;
  cancel_reason?: string | null;
  location?: ClubLocation | null;
  created_by?: string | null;
  co_organizers: string[];
  max_co_organizers_per_game?: number;
  max_friends_per_game?: number;
  is_public: boolean;
  recruiting?: boolean;
  my_field_recruitment?: "club" | "city";
  can_manage: boolean;
  is_owner: boolean;
  linked_chats: GameLinkedChat[];
  invite_token?: string;
  payment_details?: {
    card_number: string;
    recipient: string;
  };
  participants?: GameParticipant[];
}

export interface MediaUploadResponse {
  id: string;
  url: string;
  content_type: string;
  size: number;
}

export interface ClubChatsResponse {
  linked_chats: ClubChat[];
  available_chats: ClubChat[];
}
