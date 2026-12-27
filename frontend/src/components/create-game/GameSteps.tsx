import { useState } from "react";
import { CalendarDays, ChevronDown, ChevronRight, Clock3, MapPin, Search, Star } from "lucide-react";
import { Link } from "react-router-dom";
import type { ClubDetail, FieldLimits, User } from "../../types/domain";
import type { Call } from "../../types/community";
import {
  FORMAT_PRESETS,
  formatPreviewDate,
  getDefaultGameDate,
  pluralizeRu,
} from "../../utils/createGame";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { NumberStepper } from "./NumberStepper";
import { MatchPreviewTicket } from "./MatchPreviewTicket";
import {
  capacityValues,
  changeFormat,
  endLabel,
  matchesRental,
  organizerDefaults,
  type Draft,
  type Patch,
} from "./draft";
import type { PickerMode } from "./FieldPicker";

type Props = { draft: Draft; update: Patch; limits: FieldLimits; call?: Call };

export function Organizer({
  draft: d,
  update,
  call,
  limits,
  user,
  clubs,
  loading,
}: { clubs: ClubDetail[]; loading: boolean; user: User } & Props) {
  const selected = clubs.find((c) => c.id === d.selectedClubId);
  return (
    <>
      <label>
        Название
        <input
          name="title"
          value={d.title}
          required
          maxLength={limits.max_game_title_length}
          onChange={(e) => update({ title: e.target.value })}
        />
      </label>
      <label>
        Организатор
        <span className="cg-control">
          <PlayerAvatar
            name={call?.club || selected?.name || user.display_name}
            avatarUrl={call?.club ? undefined : selected ? selected.logo_url : user.avatar_url}
            size={34}
          />
          {call ? (
            <span>{call.club || "От своего имени"}</span>
          ) : (
            <>
              <select
                name="club_id"
                disabled={loading}
                value={d.selectedClubId}
                onChange={(e) => {
                  const club = clubs.find((c) => c.id === e.target.value);
                  const rental = d.rental;
                  const compatible =
                    !club ||
                    !club.city ||
                    club.city.trim().toLowerCase() === rental?.city.trim().toLowerCase();
                  update(organizerDefaults(user, limits, club, compatible ? rental : undefined));
                }}
              >
                <option value="">От своего имени</option>
                {clubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </>
          )}
        </span>
      </label>
      <div className="cg-block">
        <span>Доступ</span>
        {call ? (
          <p>Закрытая игра из клича. Каждый участник подтверждает запись сам.</p>
        ) : (
          <>
            <div className="prep-row cg-switch" role="group" aria-label="Доступ к игре">
              {[true, false].map((value) => (
                <button
                  type="button"
                  key={String(value)}
                  aria-pressed={d.isPublic === value}
                  onClick={() => update({ isPublic: value })}
                >
                  {value ? "Открытая" : "Закрытая"}
                </button>
              ))}
            </div>
            <small>
              {d.isPublic ? (
                user.is_verified ? (
                  "Игру увидят в афише"
                ) : (
                  <>
                    Для публикации привяжите Telegram или подтвердите email в{" "}
                    <Link to="/cabinet/profile?tab=account">профиле</Link>.
                  </>
                )
              ) : (
                "Игра не появится в общей афише"
              )}
            </small>
          </>
        )}
      </div>
    </>
  );
}

export function Place({
  draft: d,
  update,
  limits,
  call,
  pick,
}: Props & { pick: (mode: PickerMode) => void }) {
  const fixed = !!(call || d.selectedClubId);
  const custom = !d.field;
  return (
    <>
      <label className="cg-control">
        <MapPin />
        <input
          aria-label="Город"
          name="city"
          value={d.city}
          placeholder={fixed ? "Город клуба" : "Город"}
          readOnly={fixed}
          maxLength={limits.max_city_length}
          onChange={(e) =>
            update({
              city: e.target.value,
              field: undefined,
              rental: undefined,
              baseDefaultLocation: null,
              ...(d.baseDefaultLocation && { venue: "" }),
            })
          }
        />
      </label>
      <div className="cg-block">
        <div className="cg-control cg-venue">
          <input
            aria-label="Название поля"
            name="venue"
            value={d.venue}
            placeholder="Название поля"
            required={!!call}
            maxLength={limits.max_location_title_length}
            onChange={(e) =>
              update({
                venue: e.target.value,
                field: undefined,
                rental: undefined,
                baseDefaultLocation: null,
              })
            }
          />
          {custom && d.venue && d.baseDefaultLocation && (
            <Star className="cg-star" aria-label="Поле по умолчанию" />
          )}
          <button type="button" onClick={() => pick("catalog")} aria-label="Поиск по каталогу">
            <Search />
          </button>
        </div>
        {d.field && (
          <small>
            {[d.field.surface, d.field.lights && "Свет", d.field.rate + " ₴/ч"]
              .filter(Boolean)
              .join(" · ")}
          </small>
        )}
        {d.baseDefaultLocation?.address && d.baseDefaultLocation.address !== d.venue && (
          <small>{d.baseDefaultLocation.address}</small>
        )}
      </div>
      <button className="cg-line" type="button" onClick={() => pick("catalog")}>
        <MapPin />
        Выбрать из каталога
        <ChevronRight />
      </button>
      {!call && (
        <button className="cg-line" type="button" onClick={() => pick("bookings")}>
          <CalendarDays />
          Мои брони
          <ChevronRight />
        </button>
      )}
      <small>
        {d.rental
          ? "Данные из брони. Сверьте ставку и свяжите игру с бронью после создания."
          : call
            ? "Укажите поле для клича. Бронь оформляется отдельно."
            : "Выбор поля не создаёт бронь. Можно вписать название вручную."}
      </small>
    </>
  );
}

export function Schedule({ draft: d, update, limits, call }: Props) {
  const today = new Date().toLocaleDateString("sv-SE");
  const label =
    d.date === today
      ? "Сегодня"
      : d.date === getDefaultGameDate()
        ? "Завтра"
        : formatPreviewDate(d.date);
  const end = endLabel(d);
  return (
    <>
      <label className="cg-control cg-date">
        <CalendarDays />
        <span>{label}</span>
        {!call && (
          <>
            <ChevronDown />
            <input
              aria-label="Дата игры"
              name="date"
              type="date"
              value={d.date}
              min={today}
              required
              onChange={(e) => update({ date: e.target.value })}
            />
          </>
        )}
      </label>
      <div className="cg-pair">
        <label>
          Начало
          <input
            name="time"
            type="time"
            value={d.time}
            required
            readOnly={!!call}
            onChange={(e) => update({ time: e.target.value })}
          />
        </label>
        <label>
          Длительность
          <span className="cg-control">
            <input
              name="duration_minutes"
              value={d.durationMinutes}
              type="number"
              inputMode="numeric"
              required
              min={limits.min_duration_minutes}
              max={limits.max_duration_minutes}
              readOnly={!!call}
              onChange={(e) => update({ durationMinutes: e.target.value })}
            />
            <span>мин</span>
          </span>
        </label>
      </div>
      {!call && (
        <div className="prep-row cg-presets" role="group" aria-label="Длительность в минутах">
          {[30, 60, 90, 120]
            .filter((n) => n >= limits.min_duration_minutes && n <= limits.max_duration_minutes)
            .map((n) => (
              <button
                type="button"
                aria-pressed={Number(d.durationMinutes) === n}
                key={n}
                onClick={() => update({ durationMinutes: String(n) })}
              >
                {n}
              </button>
            ))}
        </div>
      )}
      {end && (
        <div className="cg-note">
          <Clock3 />
          Игра до {end}
        </div>
      )}
      {call && <small>Начало и длительность заданы в кличе.</small>}
      {d.rental && (
        <small>
          {matchesRental(d.rental, d.date + "T" + d.time, Number(d.durationMinutes))
            ? "Время совпадает с бронью"
            : "Время отличается от брони. Связать их можно только при совпадении."}
        </small>
      )}
    </>
  );
}

export function Format({ draft: d, update, limits, call }: Props) {
  const n = Number(d.playersPerTeam),
    teams = Number(d.teamsCount);
  const small = FORMAT_PRESETS.filter(
    (v) => v <= 7 && v >= limits.min_players_per_team && v <= limits.max_players_per_team,
  );
  function preset(v: number) {
    const count =
      v >= 6 ||
      !Number.isInteger(teams) ||
      teams < limits.min_teams ||
      teams > limits.max_teams ||
      teams * v > limits.max_players
        ? limits.min_teams
        : teams;
    update(changeFormat(String(count), String(v), limits));
  }
  return (
    <>
      {!call && (
        <div className="prep-row cg-presets" role="group" aria-label="Формат матча">
          {small.map((v) => (
            <button type="button" key={v} aria-pressed={n === v} onClick={() => preset(v)}>
              {v}×{v}
            </button>
          ))}
          <label className={"cg-more" + (!small.some((v) => v === n) ? " cg-active" : "")}>
            <span>{small.some((v) => v === n) ? "Ещё" : n + "×" + n}</span>
            <ChevronDown />
            <select
              aria-label="Игроков в команде"
              name="players_per_team"
              value={d.playersPerTeam}
              onChange={(e) => preset(Number(e.target.value))}
            >
              {Array.from(
                { length: limits.max_players_per_team - limits.min_players_per_team + 1 },
                (_, i) => i + limits.min_players_per_team,
              ).map((v) => (
                <option key={v} value={v}>
                  {v}×{v}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {call ? (
        <p>
          При таком лимите игра получит формат {n}×{n} · {teams}{" "}
          {pluralizeRu(teams, "команда", "команды", "команд")}
        </p>
      ) : (
        <div className="cg-step-row">
          <span>Команды</span>
          <NumberStepper
            name="teams_count"
            label="Команд"
            min={limits.min_teams}
            max={limits.max_teams}
            value={d.teamsCount}
            onChange={(v) => update(changeFormat(v, d.playersPerTeam, limits))}
          />
        </div>
      )}
      <div className="cg-step-row">
        <span>Мест в основе</span>
        <NumberStepper
          name="max_players"
          label="Мест в основе"
          min={limits.min_players}
          max={limits.max_players}
          value={d.maxPlayers}
          onChange={(v) => update(call ? capacityValues(v, limits) : { maxPlayers: v })}
        />
      </div>
      <small>
        {n * teams !== Number(d.maxPlayers) ? "Формат и лимит различаются. " : ""}После заполнения основы
        запись идёт в резерв.
      </small>
    </>
  );
}

export function Terms({ draft: d, update, limits, call, review }: Props & { review: () => void }) {
  const choices = [0, 1, 2, 3, 6, 12, 24, 48].filter(
    (h) => limits.min_friends_hours <= h && h <= limits.max_friends_hours,
  );
  const [custom, setCustom] = useState(
    () => !choices.some((h) => String(h) === d.friendsOpenAfterHours),
  );
  return (
    <>
      <label>
        Аренда за час
        <span className="cg-control">
          <input
            name="hourly_rate"
            type="number"
            inputMode="numeric"
            value={d.hourlyRate}
            min={limits.min_hourly_rate}
            max={limits.max_hourly_rate}
            required
            onChange={(e) => update({ hourlyRate: e.target.value })}
          />
          <span>₴</span>
        </span>
      </label>
      <MatchPreviewTicket draft={d} review={review} />
      <label className="cg-step-row">
        Запись друзей
        {call ? (
          <span>Через 6 ч</span>
        ) : custom ? (
          <span className="cg-control">
            <input
              autoFocus
              type="number"
              inputMode="numeric"
              name="friends_open_after_hours"
              value={d.friendsOpenAfterHours}
              min={limits.min_friends_hours}
              max={limits.max_friends_hours}
              required
              onChange={(e) => update({ friendsOpenAfterHours: e.target.value })}
            />
            <span>ч</span>
          </span>
        ) : (
          <span className="cg-control">
            <select
              name="friends_open_after_hours"
              value={d.friendsOpenAfterHours}
              onChange={(e) =>
                e.target.value === "custom"
                  ? setCustom(true)
                  : update({ friendsOpenAfterHours: e.target.value })
              }
            >
              {choices.map((h) => (
                <option key={h} value={h}>
                  {h ? "Через " + h + " ч" : "Сразу"}
                </option>
              ))}
              <option value="custom">Свой срок</option>
            </select>
            <ChevronDown />
          </span>
        )}
      </label>
      <button type="button" className="cg-line" onClick={review}>
        <MapPin />
        <span>
          {d.venue || d.city || "Игра"} · {d.time}–{endLabel(d)}
        </span>
        <ChevronRight />
      </button>
    </>
  );
}
