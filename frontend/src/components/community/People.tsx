import { useState } from "react";
import { CallAccess } from "./CallAccess";
import type { Me, Report, Slot } from "../../types/community";
import { levels } from "../../types/football";
import { Pick, date, local, positions, val, type Run } from "./shared";

function Slots({ items, title, name }: { items: Slot[]; title: string; name: string }) {
  const [rows, setRows] = useState(items.map((s, key) => ({ ...s, key })));
  return (
    <div className="fb">
      <b>{title}</b>
      {rows.map((r, i) => (
        <div className="fb" key={r.key}>
          <label>
            С<input name={name + "From"} type="datetime-local" required defaultValue={local(r.start)} />
          </label>
          <label>
            До
            <input name={name + "To"} type="datetime-local" required defaultValue={local(r.end)} />
          </label>
          <button
            type="button"
            className="btn ghost"
            onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
          >
            Убрать интервал
          </button>
        </div>
      ))}
      {rows.length < 14 && (
        <button
          type="button"
          className="btn secondary"
          onClick={() => setRows([...rows, { start: 0, end: 0, key: Date.now() }])}
        >
          + Интервал
        </button>
      )}
    </div>
  );
}
function slots(f: FormData, key: string) {
  const ends = f.getAll(key + "To");
  return f.getAll(key + "From").map((value, i) => ({
    start: new Date(String(value)).getTime(),
    end: new Date(String(ends[i])).getTime(),
  }));
}
function TelegramAlerts({ me, open }: { me: Me; open?: boolean }) {
  return (
    <details open={open}>
      <summary>Уведомления Telegram</summary>
      <small>После /start в боте. Сводка раз в 15 минут с 9 до 21 по Киеву.</small>
      <label className="fb-check">
        <input name="alerts" type="checkbox" defaultChecked={me.card?.alerts} />
        Отклики и приглашения
      </label>
      <label className="fb-check">
        <input name="call_alerts" type="checkbox" defaultChecked={me.card?.call_alerts} />
        Кличи по городу, позиции и времени
      </label>
    </details>
  );
}
type Props = { me: Me; run: Run };
export function Settings({
  me,
  run,
  done,
  embedded = false,
  notifications = false,
}: Props & { done: () => void; embedded?: boolean; notifications?: boolean }) {
  const c = me.card;
  return (
    <form
      className="fb-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (
          await run(
            "/me",
            {
              alias: val(f, "alias"),
              city: val(f, "city"),
              area: val(f, "area"),
              position: val(f, "position") || null,
              level: val(f, "level") || null,
              scope: val(f, "scope"),
              invites: f.has("invites"),
              photo: f.has("photo"),
              alerts: f.has("alerts"),
              call_alerts: f.has("call_alerts"),
              available: slots(f, "available"),
              exceptions: slots(f, "exceptions"),
            },
            "PUT",
          )
        )
          done();
      }}
    >
      {!embedded && <h2>Игровая карточка</h2>}
      {notifications && <TelegramAlerts me={me} open />}
      <small>Укажите игровое имя для кличей и откликов. Не добавляйте контакты, адрес или ссылки.</small>
      <label>
        Игровое имя
        <input required name="alias" maxLength={64} defaultValue={c?.alias} />
      </label>
      <div className="fb-inputs">
        <label>
          Город
          <input required name="city" maxLength={64} defaultValue={c?.city || me.city || ""} />
        </label>
        <label>
          Район
          <input name="area" maxLength={64} defaultValue={c?.area} />
        </label>
      </div>
      <div className="fb-inputs">
        <Pick title="Позиция" name="position" items={positions} initial={c?.position} empty="Не указана" />
        <Pick title="Уровень" name="level" items={levels} initial={c?.level} empty="Не указан" />
      </div>
      <label>
        Кто найдёт меня в каталоге
        <select name="scope" defaultValue={!me.wide && c?.scope === "city" ? "clubs" : c?.scope || "hidden"}>
          <option value="hidden">Не показывать</option>
          <option value="clubs">Участники общих клубов</option>
          {me.wide && <option value="city">Все игроки в приложении</option>}
        </select>
      </label>
      {!me.wide && (
        <>
          <small>
            Городские кличи могут создавать игроки с указанной возрастной группой от 18 лет.
            Можно откликаться на кличи и играть в своих клубах без указания возраста.
          </small>
          {me.age_missing && <CallAccess reason="age" run={run} className="btn secondary" />}
        </>
      )}
      <label className="fb-check">
        <input name="photo" type="checkbox" defaultChecked={c?.photo} />
        Показывать фото профиля в каталоге
      </label>
      <label className="fb-check">
        <input name="invites" type="checkbox" defaultChecked={c?.invites} />
        Получать приглашения и запросы в друзья
      </label>
      <details>
        <summary>Когда я свободен</summary>
        <small>При поиске виден только факт совпадения по времени. Используется время устройства.</small>
        <Slots title="Доступность" name="available" items={c?.available ?? []} />
        <Slots title="Исключения" name="exceptions" items={c?.exceptions ?? []} />
      </details>
      {!notifications && <TelegramAlerts me={me} />}
      <button className="fb-action">Сохранить карточку</button>
    </form>
  );
}

const actions = {
  take: "Взять в работу",
  dismiss: "Отклонить",
  limit: "Ограничить доступ",
  hide: "Скрыть клич",
  restore: "Восстановить",
  close: "Закрыть",
  appeal: "Подать апелляцию",
};
const decisions = {
  dismiss: "Жалоба отклонена",
  limit: "Доступ ограничен",
  hide: "Клич скрыт",
  restore: "Доступ восстановлен",
};
const stages = {
  new: "Получена",
  assigned: "На рассмотрении",
  decided: "Решение принято",
  appeal: "Апелляция",
  closed: "Закрыта",
};
export function Complaints({ me, run, rows }: Props & { rows: Report[] }) {
  return (
    <>
      <section className="fb-panel">
        <h2>Блокировки</h2>
        {!me.blocked.length && <small>Заблокированных игроков нет.</small>}
        {me.blocked.map((id) => (
          <button className="btn secondary" key={id} onClick={() => void run("/blocks/" + id, {}, "DELETE")}>
            Снять блокировку · …{id.slice(-6)}
          </button>
        ))}
      </section>
      <h2>Обращения</h2>
      {!rows.length && <p>Обращений нет.</p>}
      {rows.map((item) => {
        const path = "/reports/" + item.id;
        const appeal = item.can_appeal;
        return (
          <section className="fb-panel" key={item.id}>
            <small>
              {item.admin ? "Модерация" : item.mine ? "Моя жалоба" : "Обращение"} · {date(item.at)}
            </small>
            <b>{stages[item.state]}</b>
            {item.decision && (
              <p>
                {item.message && item.decision === "hide" ? "Сообщение скрыто" : decisions[item.decision]}{" "}
                {item.until && "до " + date(item.until)}
              </p>
            )}
            {item.admin && (
              <>
                <p>{item.reason}</p>
                <small>{Object.values(item.snapshot).join(" · ")}</small>
                {item.appeal && <p>{item.appeal}</p>}
              </>
            )}
            {item.can_take && (
              <button className="fb-action" onClick={() => void run(path, { action: "take" })}>
                Взять в работу
              </button>
            )}
            {item.assigned && item.state === "decided" && (
              <button className="btn secondary" onClick={() => void run(path, { action: "close" })}>
                Закрыть обращение
              </button>
            )}
            {(appeal || (item.assigned && item.state === "assigned")) && (
              <form
                className="fb"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(path, {
                    action: appeal ? "appeal" : val(f, "action"),
                    note: val(f, "note"),
                    days: Number(val(f, "days") || 7),
                  });
                }}
              >
                {!appeal && (
                  <>
                    <label>
                      Решение
                      <select name="action">
                        {["dismiss", "limit", ...(item.call || item.message ? ["hide"] : []), "restore"].map(
                          (a) => (
                            <option value={a} key={a}>
                              {item.message && a === "hide" ? "Скрыть сообщение" : actions[a]}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <label>
                      Срок ограничения, дней
                      <input type="number" name="days" min={1} max={90} defaultValue={7} />
                    </label>
                  </>
                )}
                <label>
                  Основание
                  <input name="note" required maxLength={240} />
                </label>
                <button className="fb-action">{appeal ? "Подать апелляцию" : "Применить решение"}</button>
              </form>
            )}
          </section>
        );
      })}
    </>
  );
}
