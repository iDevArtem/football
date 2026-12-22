import { Link } from "react-router-dom";
import { useState } from "react";
import { Clock3, MapPin } from "lucide-react";
import type { Me, Call } from "../../types/community";
import { levels } from "../../types/football";
import {
  ClubOptions,
  GameLink,
  GameOffer,
  Pick,
  Safety,
  date,
  intents,
  local,
  positions,
  states,
  stamp,
  val,
  type Run,
} from "./shared";

export function CallForm({ me, run, done, city }: { me: Me; run: Run; done: () => void; city?: string }) {
  const [id, setId] = useState("");
  const game = me.games.find((g) => g.id === id);
  if (!me.wide && !me.clubs.length)
    return <p>Свой клич можно опубликовать в клубе. Городские игры и отклики доступны уже сейчас.</p>;
  return (
    <form
      className="fb-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (
          await run("/calls", {
            direction: val(f, "direction"),
            intent: val(f, "intent"),
            description: val(f, "description"),
            city: val(f, "city"),
            area: val(f, "area"),
            start: game?.start ?? stamp(f, "start"),
            end: game ? game.start + game.duration * 60000 : stamp(f, "end"),
            expires: stamp(f, "expires"),
            places: Number(val(f, "places")),
            position: val(f, "position") || null,
            level: val(f, "level") || null,
            price: Number(val(f, "price")),
            payer: val(f, "payer"),
            club: val(f, "club") || null,
            game: id || null,
          })
        )
          done();
      }}
    >
      <h2>Новый клич</h2>
      <label>
        Связать с игрой
        <select value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Создать без игры</option>
          {me.games.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title} · {date(g.start)}
            </option>
          ))}
        </select>
      </label>
      <div className="fb-inputs">
        <label>
          Я
          <select name="direction">
            <option value="seek">Ищу</option>
            <option value="offer">Предлагаю</option>
          </select>
        </label>
        <label>
          Цель
          <select name="intent">
            {Object.entries(intents).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Условия
        <textarea
          name="description"
          rows={3}
          minLength={2}
          maxLength={280}
          placeholder="Нужен один вратарь на вечернюю игру"
          required
        />
      </label>
      <small>Не указывайте контакты, ссылки и точный адрес.</small>
      <div className="fb-inputs">
        <label>
          Город
          <input name="city" required maxLength={64} defaultValue={city || me.card.city} />
        </label>
        <label>
          Район
          <input name="area" required maxLength={64} defaultValue={me.card.area} />
        </label>
      </div>
      <div className="fb-inputs">
        <Pick title="Позиция" name="position" items={positions} empty="Любая" />
        <Pick title="Уровень" name="level" items={levels} />
      </div>
      <label>
        Сколько мест
        <input type="number" name="places" min={1} max={60} defaultValue={1} required />
      </label>
      <div key={id} className="fb">
        {game ? (
          <p>
            {date(game.start)} · {game.duration} минут
          </p>
        ) : (
          <>
            <label>
              Начало
              <input name="start" type="datetime-local" required min={local(Date.now())} />
            </label>
            <label>
              Окончание
              <input name="end" type="datetime-local" required />
            </label>
          </>
        )}
        <label>
          Принимать отклики до
          <input
            type="datetime-local"
            name="expires"
            required
            defaultValue={local(game?.start)}
            max={local(game?.start) || undefined}
          />
        </label>
        <label>
          Аудитория
          <select name="club" required={!me.wide} defaultValue={game?.club || ""}>
            {me.wide ? (
              <option value="">Все игроки города</option>
            ) : (
              <option value="">Выберите клуб</option>
            )}
            <ClubOptions me={me} />
          </select>
        </label>
      </div>
      <div className="fb-inputs">
        <label>
          Стоимость, ₴<input name="price" type="number" min={0} max={100000} defaultValue={0} required />
        </label>
        <label>
          Кто платит
          <select name="payer">
            <option value="player">Игрок</option>
            <option value="organizer">Организатор</option>
          </select>
        </label>
      </div>
      <small>0 ₴ означает бесплатное участие. Укажите ожидаемую сумму за одного игрока.</small>
      <button className="fb-action">Опубликовать</button>
    </form>
  );
}
export function CallGameForm({ row, run }: { row: Call; run: Run }) {
  return (
    <form
      className="fb"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run("/calls/" + row.id + "/game", {
          title: val(f, "title"),
          capacity: Number(val(f, "capacity")),
          hourly_rate: Number(val(f, "rate")),
          field: val(f, "field"),
        });
      }}
    >
      <small>
        Игра будет закрытой. Для клубного клича нужны права организатора. Участники подтверждают
        запись сами.
      </small>
      <label>
        Название
        <input required name="title" defaultValue="Футбол" maxLength={64} />
      </label>
      <label>
        Поле
        <input required name="field" maxLength={64} />
      </label>
      <div className="fb-inputs">
        <label>
          Вместимость
          <input name="capacity" type="number" required min={2} max={60} defaultValue={10} />
        </label>
        <label>
          Аренда, ₴/ч
          <input name="rate" type="number" required min={0} max={100000} defaultValue={0} />
        </label>
      </div>
      <button className="fb-action">Создать встречу</button>
    </form>
  );
}

export function CallItem({ row, run, me, onField = false }: { row: Call; run: Run; me: Me; onField?: boolean }) {
  const path = "/calls/" + row.id;
  const action = (name: string, key?: string) => void run(path + "/action/" + name, { key });
  const active = ["filled", "open"].includes(row.state);
  return (
    <article className="fb-panel">
      <div className="cm-row">
        <span className="cm-badge">
          {row.direction === "seek" ? "Ищу" : "Предлагаю"} · {intents[row.intent]}
        </span>
        <small>{active ? "Мест · " + row.left + " из " + row.places : states[row.state]}</small>
      </div>
      <h2>{row.description}</h2>
      <small>
        <MapPin size={16} />
        {row.city} · {row.area}
        {row.club && " · " + row.club}
      </small>
      <small>
        <Clock3 size={16} />
        {date(row.start)} — {date(row.end)}
      </small>
      <b>
        {[
          positions[row.position],
          levels[row.level],
          row.price
            ? row.price + " ₴ · платит " + (row.payer === "player" ? "игрок" : "организатор")
            : "Бесплатно",
        ]
          .filter(Boolean)
          .join(" · ")}
      </b>
      <small>
        {row.mine ? "Ваш клич" : row.name} · до {date(row.expires)}
      </small>
      {onField && (
        <>
          <b>На поле · {1 + row.places - row.left} из {row.places + 1}</b>
          <div className="cm-row"><b>{row.mine ? "Вы" : row.name}</b><small>Автор · На поле</small></div>
        </>
      )}
      {!onField && active && <Link to={"/?call=" + row.id}>Выйти на поле</Link>}
      {row.training && <Link to={"/training?lesson=" + row.training}>Открыть тренировку</Link>}
      {row.mine ? (
        <>
          {row.game_id && <GameLink id={row.game_id} />}
          {row.replies.map((r, i) => (
            <div className="fb cm-offer" key={r.key}>
              <b>
                {r.name} · №{i + 1 + Number(onField)}
              </b>
              <small>{states[r.state]}</small>
              {active && r.state === "pending" && (
                <div className="cm-row">
                  <button
                    className="btn primary"
                    disabled={!row.left}
                    onClick={() => action("accept", r.key)}
                  >
                    Принять
                  </button>
                  <button className="btn secondary" onClick={() => action("reject", r.key)}>
                    Отклонить
                  </button>
                </div>
              )}
              <Safety run={run} target={{ call: row.id, reply: r.key }} />
            </div>
          ))}
          {active && !row.linked && (
            <Link to={"/training?tab=new&call=" + row.id} state={{ call: row }}>
              Создать тренировку из клича
            </Link>
          )}
          {active && !row.linked && (
            <details>
              <summary>Создать игру из клича</summary>
              <CallGameForm row={row} run={run} />
            </details>
          )}
          {active && (
            <details>
              <summary>Снять клич</summary>
              <small>Связанная игра останется в расписании.</small>
              <button className="btn secondary" onClick={() => action("cancel")}>
                Подтвердить снятие
              </button>
            </details>
          )}
        </>
      ) : (
        <>
          {row.response && <b>{states[row.response]}</b>}
          {me.card && row.state === "open" && (!row.response || row.response === "withdrawn") && (
            <button className="fb-action" onClick={() => action("reply")}>
              Откликнуться
            </button>
          )}
          {active && row.response === "accepted" && row.offer && (
            <GameOffer game={row.offer} path={path + "/action/join"} run={run} />
          )}
          {active && row.response === "accepted" && !row.offer && row.linked && !row.training && !row.public_game && (
            <small>
              Проверьте разрешение на приглашения. Для закрытых игр действуют ограничения клуба.
            </small>
          )}
          {row.public_game && <GameLink id={row.public_game} />}
          {row.response === "joined" && row.offer && <GameLink id={row.offer.id} />}
          {active && ["pending", "accepted"].includes(row.response) && (
            <button className="btn secondary" onClick={() => action("withdraw")}>
              Отозвать отклик
            </button>
          )}
          <Safety run={run} target={{ call: row.id }} />
        </>
      )}
    </article>
  );
}
