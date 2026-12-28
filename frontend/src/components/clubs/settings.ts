import type { ClubDetail, FieldLimits } from "../../types/domain";

export function settingsDraft(club: ClubDetail) {
  const location = club.default_location;
  return {
    logoUrl: club.logo_url ?? null,
    name: club.name || "",
    slug: club.slug || "",
    city: club.city || "",
    description: club.description || "",
    visibility: club.visibility || "public",
    locTitle: location?.title || "",
    locAddress: location?.address || "",
    locLat: String(location?.latitude ?? ""),
    locLng: String(location?.longitude ?? ""),
    maxPlayers: String(club.default_max_players ?? 15),
    duration: String(club.default_duration_minutes ?? 90),
    rate: String(club.default_hourly_rate ?? 600),
  };
}

export type SettingsDraft = ReturnType<typeof settingsDraft>;

type MatchLimits = Pick<FieldLimits,
  "min_players" | "max_players" | "min_duration_minutes" | "max_duration_minutes" |
  "min_hourly_rate" | "max_hourly_rate"
>;

export function settingsPayload(draft: SettingsDraft, limits?: MatchLimits) {
  const name = draft.name.trim();
  const slug = draft.slug.trim();
  if (!name) return "Название клуба не может быть пустым";
  if (!slug) return "Короткий адрес (slug) не может быть пустым";
  if (!limits) return "Не удалось загрузить ограничения для матчей";

  const max = Number(draft.maxPlayers);
  const minutes = Number(draft.duration);
  const rate = Number(draft.rate);
  if (!Number.isInteger(max) || max < limits.min_players || max > limits.max_players) {
    return `Игроков в основе — от ${limits.min_players} до ${limits.max_players}`;
  }
  if (!Number.isInteger(minutes) || minutes < limits.min_duration_minutes || minutes > limits.max_duration_minutes) {
    return `Длительность матча — от ${limits.min_duration_minutes} до ${limits.max_duration_minutes} минут`;
  }
  if (!draft.rate.trim() || !Number.isInteger(rate) || rate < limits.min_hourly_rate || rate > limits.max_hourly_rate) {
    return `Аренда должна быть целым числом от ${limits.min_hourly_rate} до ${limits.max_hourly_rate}`;
  }

  const title = draft.locTitle.trim();
  const address = draft.locAddress.trim();
  const lat = draft.locLat.trim();
  const lng = draft.locLng.trim();
  let location: ClubDetail["default_location"] = null;
  if (title || address || lat || lng) {
    if (!lat || !lng) return "Укажите широту и долготу площадки или очистите поля площадки";
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      return "Некорректные координаты площадки (широта -90..90, долгота -180..180)";
    }
    location = { title, address, latitude, longitude };
  }
  return {
    name,
    slug,
    city: draft.city.trim() || null,
    description: draft.description.trim() || null,
    logo_url: draft.logoUrl || null,
    visibility: draft.visibility,
    default_location: location,
    default_max_players: max,
    default_duration_minutes: minutes,
    default_hourly_rate: rate,
  };
}
