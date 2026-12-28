import assert from "node:assert/strict";
import { it } from "node:test";
import type { ClubDetail } from "../../types/domain";
import { settingsDraft, settingsPayload } from "./settings.ts";

const club: ClubDetail = {
  id: "team", name: " Сокол ", slug: " falcon ", city: " ",
  visibility: "public", is_active: true, my_status: "active", my_roles: ["owner"],
  default_hourly_rate: 0,
  default_location: { title: " Парк ", address: "", latitude: 0, longitude: 0 },
};
const limits = {
  min_players: 2, max_players: 30, min_duration_minutes: 15, max_duration_minutes: 120,
  min_hourly_rate: 0, max_hourly_rate: 2000,
};
const draft = settingsDraft(club);

it("Сохраняет нулевую аренду и координаты, очищает пробелы и подставляет значения по умолчанию", () => {
  assert.deepEqual(settingsPayload(draft, limits), {
    name: "Сокол", slug: "falcon", city: null, description: null, logo_url: null, visibility: "public",
    default_location: { title: "Парк", address: "", latitude: 0, longitude: 0 },
    default_max_players: 15, default_duration_minutes: 90, default_hourly_rate: 0,
  });
});

it("Разрешает очистить площадку целиком, отклоняет неполные и неверные координаты", () => {
  const empty = settingsPayload({ ...draft, locTitle: "", locLat: "", locLng: "" }, limits);
  assert.ok(typeof empty === "object");
  assert.equal(empty.default_location, null);
  for (const patch of [{ locLat: "" }, { locLat: "91" }, { locLng: "-181" }, { locLng: "нет" }]) {
    assert.equal(typeof settingsPayload({ ...draft, ...patch }, limits), "string");
  }
});

it("Проверяет название, адрес и ограничения сервера перед сохранением", () => {
  assert.equal(typeof settingsPayload(draft), "string");
  for (const patch of [
    { name: "  " }, { slug: "" }, { rate: "" }, { rate: "2.5" }, { rate: "2001" },
    { maxPlayers: "31" }, { maxPlayers: "1" }, { duration: "14" }, { duration: "121" },
  ]) {
    assert.equal(typeof settingsPayload({ ...draft, ...patch }, limits), "string");
  }
});
