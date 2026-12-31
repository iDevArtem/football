import { useState } from "react";
import { CalendarCheck, CalendarDays, ChevronDown, Clock3, MapPin, Search, Star } from "lucide-react";
import { Link } from "react-router-dom";
import type { ClubDetail, FieldLimits, User } from "../../types/domain";
import {
  FORMAT_PRESETS,
  gameKinds,
  formatPreviewDate,
  getDefaultGameDate,
  isTraining,
  minimumPlayers,
  pluralizeRu,
} from "../../utils/createGame";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { NumberStepper } from "./NumberStepper";
import { MatchPreviewTicket } from "./MatchPreviewTicket";
import {
  changeFormat,
  endLabel,
  matchesRental,
  organizerDefaults,
  type Draft,
  type Patch,
} from "./draft";
import type { PickerMode } from "./FieldPicker";

type Props = { draft: Draft; update: Patch; limits: FieldLimits };

export function Kind({ draft: d, update }: Props) {
  const kind = isTraining(d.kind) ? "training" : "match";
  return (
    <label className="cg-kind">
      {gameKinds[kind]} <ChevronDown size={15} />
      <select aria-label="Тип встречи" value={kind} onChange={(e) => {
        const next = e.target.value === "training" ? "training" : "match";
        update({
          kind: next,
          title: d.title === "Футбол" || d.title === gameKinds[kind]
            ? next === "match" ? "Футбол" : gameKinds[next]
            : d.title,
        });
      }}>
        <option value="match">Игра</option>
        <option value="training">Тренировка</option>
      </select>
    </label>
  );
}

export function Training({ draft: d, update }: Props) {
  return <>
    <label>
      Что отрабатываем
      <input maxLength={500} value={d.program ?? ""} placeholder="Например, удары по воротам"
        onChange={(e) => update({ program: e.target.value })} />
    </label>
    <details>
      <summary>{d.coach?.trim() ? "Тренер · " + d.coach : "Приглашённый тренер"}</summary>
      <small>Имя появится в карточке тренировки. О занятии с тренером договоритесь отдельно.</small>
      <input aria-label="Имя тренера" maxLength={80} value={d.coach ?? ""} placeholder="Имя тренера"
        onChange={(e) => update({ coach: e.target.value })} />
    </details>
  </>;
}

export function Organizer({
  draft: d,
  update,
  limits,
  user,
  clubs,
  loading,
}: { clubs: ClubDetail[]; loading: boolean; user: User } & Props) {
  const selected = clubs.find((c) => c.id === d.selectedClubId);
  return (
    <>
      <details open>
        <summary>{d.title || "Название"} · {selected?.name || "От своего имени"}</summary>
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
      {(!!clubs.length || loading) && <label>
        Организатор
        <span className="cg-control">
          <PlayerAvatar
            name={selected?.name || user.display_name}
            avatarUrl={selected ? selected.logo_url : user.avatar_url}
            size={34}
          />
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
        </span>
      </label>}
      </details>
      <div className="cg-block">
        <div className="prep-row cg-switch" role="group" aria-label="Доступ">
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
              "Игра появится на поле города"
            ) : (
              <>
                Для публикации привяжите Telegram или подтвердите email в{" "}
                <Link to="/cabinet/profile?tab=account">профиле</Link>.
              </>
            )
          ) : (
            "По приглашению, без публикации в городе"
          )}
        </small>
      </div>
    </>
  );
}

export function Place({
  draft: d,
  update,
  limits,
  pick,
  editing,
}: Props & { editing?: boolean; pick: (mode: PickerMode) => void }) {
  const fixed = !!d.selectedClubId;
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
              venueHint: "", venueSetting: "", venueAddress: "",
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
            placeholder="Поле или адрес"
            maxLength={limits.max_location_title_length}
            onChange={(e) =>
              update({
                venue: e.target.value,
                ...(!e.target.value.trim() && { venueHint: "", venueSetting: "", venueAddress: "" }),
                field: undefined,
                rental: undefined,
                baseDefaultLocation: null,
              })
            }
          />
          {custom && d.venue && d.baseDefaultLocation && (
            <Star className="cg-star" aria-label="Поле по умолчанию" />
          )}
          <button type="button" onClick={() => pick("catalog")} aria-label="Поиск по каталогу" title="Каталог полей">
            <Search />
          </button>
          {!editing && <button type="button" onClick={() => pick("bookings")} aria-label="Мои брони" title="Мои брони">
            <CalendarCheck />
          </button>}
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
      {d.venue.trim() && (
        <details className="cg-block">
          <summary>{[d.venueSetting, d.venueAddress, d.venueHint].filter(Boolean).join(" · ") || "Зал или улица, адрес и уточнение"}</summary>
          <label className="cg-control">
            <select aria-label="Тип площадки" value={d.venueSetting || d.baseDefaultLocation?.setting || ""} onChange={e =>
              update({ baseDefaultLocation: d.baseDefaultLocation && {...d.baseDefaultLocation,setting:undefined}, venueSetting: e.target.value === "Зал" ? "Зал" : e.target.value === "Улица" ? "Улица" : "" })}>
              <option value="">Тип площадки не указан</option>
              <option>Зал</option><option>Улица</option>
            </select>
          </label>
          {(!d.baseDefaultLocation || (d.baseDefaultLocation.title && !d.field)) && <label className="cg-control">
            <input aria-label="Адрес площадки" placeholder="Улица и дом" maxLength={limits.max_address_length}
              value={d.venueAddress || d.baseDefaultLocation?.address || ""} onChange={e => update(d.baseDefaultLocation
                ? {baseDefaultLocation: {title:d.venue, address:e.target.value, hint:d.baseDefaultLocation.hint, setting:d.baseDefaultLocation.setting}}
                : {venueAddress:e.target.value})}/>
          </label>}
          <label className="cg-control">
            <input aria-label="Уточнение к площадке" placeholder="Например, вход со двора" maxLength={60}
              value={d.venueHint || d.baseDefaultLocation?.hint || ""} onChange={e => update({ baseDefaultLocation:d.baseDefaultLocation && {...d.baseDefaultLocation,hint:undefined}, venueHint: e.target.value })}/>
          </label>
        </details>
      )}
      {d.rental && <small>Данные из брони. Проверьте ставку и время.</small>}
      {d.field && !d.rental && <small>Выбор поля не создаёт бронь.</small>}
    </>
  );
}

export function Schedule({ draft: d, update, limits }: Props) {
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
      </label>
      <div className="cg-pair">
        <label>
          Начало
          <input
            name="time"
            type="time"
            value={d.time}
            required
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
              onChange={(e) => update({ durationMinutes: e.target.value })}
            />
            <span>мин</span>
          </span>
        </label>
      </div>
      {end && (
        <div className="cg-note">
          <Clock3 />
          {isTraining(d.kind) ? "Тренировка" : "Игра"} до {end}
        </div>
      )}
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

export function Format({ draft: d, update, limits, editing }: Props & { editing?: boolean }) {
  const match = !isTraining(d.kind);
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
      <div className="cg-step-row">
        <span>{d.flexible ? "Сколько нужно" : "Мест"}</span>
        <NumberStepper name="max_players" label="Сколько игроков" min={minimumPlayers(d.kind, limits)}
          max={limits.max_players} value={d.maxPlayers} onChange={(v) => update({ maxPlayers: v })} />
      </div>
      <details>
        <summary>{d.flexible ? "Открытый набор" : d.targetPlayers ? "Нужно от " + d.targetPlayers : "Условия набора"}
          {match && d.teamFormat ? " · " + teams + " " + pluralizeRu(teams, "команда", "команды", "команд") + " по " + n : ""}
        </summary>
        <div className="cg-block">
          <label className="cg-link">
            <input type="checkbox" disabled={editing} checked={!!d.flexible} onChange={(e) => update({ flexible: e.target.checked })} />
            Принимать сверх минимума
          </label>
          {d.flexible
            ? <small>Продолжим запись до {limits.max_players} человек.</small>
            : <label className="cg-step-row">Минимум
                <input type="number" inputMode="numeric" value={d.targetPlayers ?? ""}
                  min={minimumPlayers(d.kind, limits)} max={d.maxPlayers} placeholder={d.maxPlayers}
                  onChange={(e) => update({ targetPlayers: e.target.value })} />
              </label>}
          {match && <label className="cg-link">
            <input type="checkbox" checked={!!d.teamFormat}
              onChange={(e) => update({ teamFormat: e.target.checked })} />
            Задать формат команд
          </label>}
      {match && d.teamFormat && <>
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
        {n * teams !== Number(d.maxPlayers) && <small>Формат и число мест различаются.</small>}
      </>}
        </div>
      </details>
    </>
  );
}

export function Terms({ draft: d, update, limits, review }: Props & { review?: () => void }) {
  const choices = [0, 1, 2, 3, 6, 12, 24, 48].filter(
    (h) => limits.min_friends_hours <= h && h <= limits.max_friends_hours,
  );
  const [custom, setCustom] = useState(
    () => !choices.some((h) => String(h) === d.friendsOpenAfterHours),
  );
  return (
    <>
      {d.entryFee === undefined && <>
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
      {Number(d.hourlyRate) > 0 && <>
        <div className="prep-row cg-switch" role="group" aria-label="Когда оплачивать">
          {(["before", "after"] as const).map((timing) => (
            <button type="button" key={timing} aria-pressed={(d.paymentTiming ?? "after") === timing}
              onClick={() => update({ paymentTiming: timing })}>
              {timing === "before" ? "До начала" : "После окончания"}
            </button>
          ))}
        </div>
        {d.paymentTiming === "before" && <small>Отметьте полученные деньги в карточке. После встречи они зачтутся при расчёте.</small>}
      </>}
      </>}
      {review && <MatchPreviewTicket draft={d} review={review} />}
      <details>
        <summary>Запись друзей · {Number(d.friendsOpenAfterHours) ? "через " + d.friendsOpenAfterHours + " ч" : "сразу"}</summary>
      <label className="cg-step-row">
        Запись друзей
        {custom ? (
          <span className="cg-control">
            <input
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
      </details>
    </>
  );
}
